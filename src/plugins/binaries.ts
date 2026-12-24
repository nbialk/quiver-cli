import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import { Readable } from "node:stream";
import { gunzipSync } from "node:zlib";
import * as tar from "tar";
import { fileDigest, jsonDigest } from "../catalog/digest.js";
import { readBounded } from "../github/api.js";
import type { PluginEntry } from "../lockfile/schema.js";
import { assertSafeMutationPath } from "../path.js";
import { isManaged, type BinaryPin } from "./requirements.js";

const MAX_DOWNLOAD = 64 * 1024 * 1024;
const MAX_EXPANDED = 128 * 1024 * 1024;
export const hostTarget = `${process.platform}-${process.arch}`;

export const cacheRoot = (): string => {
  const xdg = process.env["XDG_CACHE_HOME"];
  return xdg && isAbsolute(xdg) ? xdg : resolve(homedir(), ".cache");
};

const paths = (command: string, pin: BinaryPin) => {
  const asset = pin.assets[hostTarget];
  if (!asset)
    throw new Error(`${command}: no managed release asset for ${hostTarget}`);
  const key = jsonDigest([command, pin.github, asset.digest]).slice(7);
  const dir = resolve(cacheRoot(), "quiver", "binaries", key);
  const binary = resolve(dir, "bin", command);
  const receipt = resolve(dir, "sha256");
  assertSafeMutationPath(cacheRoot(), binary, "Managed executable");
  assertSafeMutationPath(cacheRoot(), receipt, "Managed executable receipt");
  return { asset, dir, binary, receipt };
};

// Keep the receipt outside the directory exposed to agent shells. Never fall
// back to PATH for a missing pin, corrupt cache entry, or unsupported platform.
export const cachedBinary = (
  command: string,
  pin: BinaryPin,
): string | undefined => {
  const { dir, binary, receipt } = paths(command, pin);
  if (!lstatSync(dir, { throwIfNoEntry: false })) return;
  const stat = lstatSync(binary, { throwIfNoEntry: false });
  const receiptStat = lstatSync(receipt, { throwIfNoEntry: false });
  if (
    !stat?.isFile() ||
    stat.nlink !== 1 ||
    !(stat.mode & 0o100) ||
    stat.size > MAX_EXPANDED ||
    !receiptStat?.isFile() ||
    receiptStat.nlink !== 1 ||
    receiptStat.size !== 71 ||
    readdirSync(dirname(binary)).length !== 1 ||
    readFileSync(receipt, "utf8") !== fileDigest(binary)
  ) {
    throw new Error(
      `${command}: damaged binary cache at ${dir}. Remove that entry and run quiver-cli sync --install.`,
    );
  }
  return binary;
};

const download = async (
  pin: BinaryPin,
  asset: { name: string; digest: string },
): Promise<Buffer> => {
  // Only public GitHub release assets. No credentials or installer scripts.
  const url = `https://github.com/${pin.github}/releases/download/${encodeURIComponent(pin.tag)}/${asset.name}`;
  const signal = AbortSignal.timeout(60_000);
  const response = await fetch(url, { signal });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_DOWNLOAD
  ) {
    await response.body?.cancel();
    throw new Error(
      `Could not download ${asset.name} (HTTP ${response.status}, limit 64 MiB)`,
    );
  }
  const compressed = await readBounded(
    Readable.fromWeb(response.body),
    MAX_DOWNLOAD,
    signal,
  );
  if (
    `sha256:${createHash("sha256").update(compressed).digest("hex")}` !==
    asset.digest
  ) {
    throw new Error(`${asset.name}: SHA-256 checksum mismatch`);
  }
  return gunzipSync(compressed, { maxOutputLength: MAX_EXPANDED });
};

// Use the raw parser: it cannot decompress another layer and no archive path,
// mode or owner is ever passed to the filesystem.
const executableBytes = (bytes: Buffer, command: string): Buffer => {
  const parser = new tar.Parser({ strict: true });
  parser.push(bytes);
  parser.end();
  const chunks: Uint8Array[] = [];
  let entries = 0;
  let size = 0;
  let selected = false;
  for (let event = parser.next(); event; event = parser.next()) {
    if (event.type === "entry") {
      const { entry } = event;
      const name = entry.path.replace(/^\.\//, "");
      if (
        ++entries > 1024 ||
        entry.ignore ||
        !["File", "OldFile"].includes(entry.type) ||
        /[\\/:\x00-\x1f]/.test(name) ||
        !name ||
        name === "." ||
        name === ".."
      ) {
        throw new Error("Unsafe binary archive entry");
      }
      selected = name === command;
      if (!selected) continue;
      if (size || !entry.size || entry.size > MAX_EXPANDED)
        throw new Error(`Invalid ${command} entry`);
      size = entry.size;
    } else if (event.type === "body" && selected) {
      chunks.push(event.data);
    } else if (event.type === "entryEnd") {
      selected = false;
    }
  }
  const executable = Buffer.concat(chunks);
  const end = bytes.subarray(parser.position, parser.position + 1024);
  if (!size || executable.length !== size || !end.equals(Buffer.alloc(1024)))
    throw new Error(`Missing ${command} or incomplete binary archive`);
  return executable;
};

const installBinary = async (
  command: string,
  pin: BinaryPin,
): Promise<boolean> => {
  if (cachedBinary(command, pin)) return false;
  const bytes = executableBytes(
    await download(pin, paths(command, pin).asset),
    command,
  );
  const { dir } = paths(command, pin);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  const stage = mkdtempSync(resolve(dirname(dir), ".stage-"));
  try {
    const bin = resolve(stage, "bin");
    mkdirSync(bin, { mode: 0o700 });
    const executable = resolve(bin, command);
    writeFileSync(executable, bytes, { flag: "wx", mode: 0o700 });
    writeFileSync(resolve(stage, "sha256"), fileDigest(executable), {
      flag: "wx",
      mode: 0o600,
    });
    try {
      renameSync(stage, dir);
    } catch (error) {
      // Another project may have installed the same immutable object first.
      if (!cachedBinary(command, pin)) throw error;
      return false;
    }
    return true;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
};

export const installBinaries = async (
  id: string,
  entry: PluginEntry,
): Promise<string[]> => {
  const restored: string[] = [];
  for (const { command } of entry.requires.filter(isManaged)) {
    const pin = entry.binaries?.[command];
    if (!pin)
      throw new Error(`${command} is not locked. Run quiver-cli update ${id}.`);
    if (await installBinary(command, pin))
      restored.push(`${command} ${pin.version}`);
  }
  return restored;
};
