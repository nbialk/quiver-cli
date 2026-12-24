import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { lt } from "semver";
import { jsonDigest } from "../catalog/digest.js";
import { readLockfile } from "../lockfile/io.js";
import { assertSafeMutationPath } from "../path.js";
import { cacheRoot, cachedBinary } from "./binaries.js";
import { latestRelease } from "./releases.js";
import { isManaged, releaseVersion } from "./requirements.js";

const DAY = 24 * 60 * 60 * 1000;

const installedPlugin = (root: string, id: string) => {
  const entry = readLockfile(root)?.entries[id];
  if (entry?.type !== "plugin" || !entry.binaries) {
    throw new Error(
      `Missing binary pins for ${id}. Run quiver-cli update ${id}.`,
    );
  }
  return entry;
};

/** Entry point used by the generated OpenCode server module. Never downloads. */
export const managedPaths = (
  root: string,
  id: string,
): Record<string, string> => {
  const entry = installedPlugin(root, id);
  return Object.fromEntries(
    entry.requires.filter(isManaged).map(({ command }) => {
      const pin = entry.binaries?.[command];
      const path = pin && cachedBinary(command, pin);
      if (!path)
        throw new Error(
          `Missing ${command} for ${id}. Run quiver-cli sync --install.`,
        );
      return [command, path];
    }),
  );
};

// Server and TUI can start concurrently in different processes. Publish the
// result with a rename, including failed attempts, so neither hammers GitHub.
const dailyVersion = async (repo: string): Promise<string | null> => {
  const dir = resolve(cacheRoot(), "quiver", "release-checks");
  const file = resolve(dir, jsonDigest(repo.toLowerCase()).slice(7));
  const pending = `${file}.pending`;
  assertSafeMutationPath(cacheRoot(), file, "Release cache");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const read = () => {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat || Date.now() - stat.mtimeMs >= DAY) return undefined;
    if (!stat.isFile() || stat.size > 256) return null;
    return releaseVersion(readFileSync(file, "utf8"));
  };
  const cached = read();
  if (cached !== undefined) return cached;
  const claim = lstatSync(pending, { throwIfNoEntry: false });
  if (claim?.isFile() && Date.now() - claim.mtimeMs > 30_000)
    unlinkSync(pending);
  try {
    writeFileSync(pending, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    for (let attempt = 0; attempt < 30; attempt++) {
      await delay(200);
      const version = read();
      if (version !== undefined) return version;
    }
    return null;
  }
  try {
    const recent = read();
    if (recent !== undefined) return recent;
    const latest = await latestRelease(repo).catch(() => null);
    const version = releaseVersion(latest?.tag);
    writeFileSync(pending, version ?? "");
    renameSync(pending, file);
    return version;
  } finally {
    if (lstatSync(pending, { throwIfNoEntry: false })) unlinkSync(pending);
  }
};

/** Startup is best effort. Never stop a session or change the project's pins. */
export const notifyManagedUpdates = async (
  root: string,
  id: string,
  notify: (message: string) => void,
): Promise<void> => {
  if (process.env["CI"] || process.env["QUIVER_NO_UPDATE_NOTIFIER"]) return;
  try {
    const { binaries } = installedPlugin(root, id);
    const local = existsSync(resolve(root, "node_modules/.bin/quiver-cli"));
    const cli = !local
      ? "quiver-cli"
      : existsSync(resolve(root, "pnpm-lock.yaml"))
        ? "pnpm exec quiver-cli"
        : "./node_modules/.bin/quiver-cli";
    const target = /^plugin:[A-Za-z0-9._-]+$/.test(id)
      ? id
      : `'${id.replaceAll("'", "'\\''")}'`;
    for (const [command, pin] of Object.entries(binaries ?? {})) {
      const version = await dailyVersion(pin.github);
      if (version && lt(pin.version, version)) {
        notify(
          `${command} ${pin.version} → ${version}. Run ${cli} update ${target}.`,
        );
      }
    }
  } catch {
    // Explicit check bypasses this cache and reports errors.
  }
};
