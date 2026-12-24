import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import * as tar from "tar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "../src/cli.js";
import { add } from "../src/commands/add.js";
import { check } from "../src/commands/check.js";
import { init } from "../src/commands/init.js";
import { remove } from "../src/commands/remove.js";
import { sync } from "../src/commands/sync.js";
import { update } from "../src/commands/update.js";
import {
  emptyLockfile,
  readLockfile,
  writeLockfile,
} from "../src/lockfile/io.js";
import type { PluginEntry } from "../src/lockfile/schema.js";
import { hostTarget } from "../src/plugins/binaries.js";
import { validatePluginRequirements } from "../src/plugins/requirements.js";
import { managedPaths, notifyManagedUpdates } from "../src/plugins/startup.js";
import * as ui from "../src/ui/prompts.js";

const id = "plugin:demo";
const otherTarget = hostTarget === "linux-x64" ? "darwin-arm64" : "linux-x64";
const requirement = {
  command: "demo",
  latest: { github: "example/tool" },
  managed: {
    assets: { [hostTarget]: "native.tar.gz", [otherTarget]: "other.tar.gz" },
  },
};
const text = (path: string) => readFileSync(path, "utf8");
const archive = (...entries: (tar.HeaderData & { body?: string })[]) => {
  const chunks: Uint8Array[] = [];
  for (const { body, ...data } of entries) {
    const bytes = Buffer.from(body ?? "");
    const header = new tar.Header({
      type: "File",
      mode: 0o644,
      size: bytes.length,
      ...data,
    });
    header.encode();
    chunks.push(
      header.block!,
      bytes,
      Buffer.alloc((512 - (bytes.length % 512)) % 512),
    );
  }
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
};

let base: string, root: string, source: string, cache: string, lockPath: string;
let version: string, bytes: Buffer;
const fixture = (v: string) => {
  version = v;
  bytes = archive(
    { path: "demo", body: `#!/bin/sh\necho 'demo ${v}'\n` },
    { path: "LICENSE", body: "Test license" },
  );
};
const release = () => ({
  tag_name: `v${version}`,
  assets: [
    {
      name: "native.tar.gz",
      digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    },
    { name: "other.tar.gz", digest: `sha256:${"b".repeat(64)}` },
  ],
});
const fetchMock = vi.fn(async (url: string) => {
  if (url === "https://api.github.com/repos/example/tool/releases/latest")
    return Response.json(release());
  if (
    url ===
    `https://github.com/example/tool/releases/download/v${version}/native.tar.gz`
  ) {
    return new Response(new Uint8Array(bytes));
  }
  throw new Error(`Unexpected fetch ${url}`);
});
const options = (...args: string[]) => ({
  ...parse(args).options,
  targetRoot: root,
});
const result = () =>
  JSON.parse(vi.mocked(console.log).mock.calls.at(-1)![0] as string);
const entry = () => readLockfile(root)!.entries[id] as PluginEntry;
const installed = () => managedPaths(root, id).demo!;
const configure = (requires: unknown[]) =>
  writeFileSync(
    join(source, "config.json"),
    JSON.stringify({
      plugins: {
        demo: { provider: "opencode", sourcePath: "plugins/demo.ts", requires },
      },
    }),
  );
const install = async () => {
  mkdirSync(join(root, ".agents"));
  writeFileSync(join(root, ".agents/config.json"), "{}");
  const lock = emptyLockfile(`local:${source}`);
  lock.providers = ["opencode"];
  writeLockfile(root, lock);
  await add(options("add", id, "--json"));
};
const checkPlugin = async (...flags: string[]) => {
  await check(options("check", id, "--json", ...flags));
  return result();
};

beforeEach(() => {
  process.exitCode = 0;
  base = mkdtempSync(join(tmpdir(), "quiver managed "));
  root = join(base, "project");
  source = join(base, "catalog");
  cache = join(base, "cache");
  lockPath = join(root, "quiver.lock");
  mkdirSync(root);
  mkdirSync(join(source, "plugins"), { recursive: true });
  writeFileSync(
    join(source, "plugins/demo.ts"),
    "export const withBinaries = () => ({});\n",
  );
  configure([requirement]);
  fixture("1.0.0");
  vi.stubEnv("XDG_CACHE_HOME", cache);
  vi.stubEnv("CI", "");
  vi.stubEnv("QUIVER_NO_UPDATE_NOTIFIER", "");
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});
  for (const name of ["info", "success", "warn", "error"] as const)
    vi.spyOn(ui, name).mockResolvedValue();
});

afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
  rmSync(base, { recursive: true, force: true });
});

describe("managed GitHub binaries", () => {
  it("pins all targets, downloads only the host, and loads the right binary without PATH", async () => {
    await install();
    expect(entry().binaries?.demo).toMatchObject({
      github: "example/tool",
      version,
      tag: "v1.0.0",
      assets: {
        [hostTarget]: release().assets[0],
        [otherTarget]: release().assets[1],
      },
    });
    expect(text(lockPath)).not.toContain(cache);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(readdirSync(dirname(installed()))).toEqual(["demo"]);
    const dir = join(root, ".opencode/plugins/quiver-demo-managed");
    expect(text(join(dir, "server.js"))).toContain("withBinaries(paths)");
    expect(text(join(dir, "tui.js"))).toContain("ctx.ui.toast.show");
    fetchMock.mockClear();
    vi.stubEnv("PATH", "");
    expect(await checkPlugin("--offline")).toMatchObject({
      ok: true,
      pluginDependencies: [
        {
          managed: true,
          lockedVersion: version,
          installedVersion: version,
          freshness: "not-checked",
        },
      ],
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await remove(options("remove", id));
    expect(existsSync(dir)).toBe(false);
  });

  it("installs the selected plugin during init without executing a downloaded file", async () => {
    const marker = join(base, "ran");
    bytes = archive({ path: "demo", body: `#!/bin/sh\ntouch '${marker}'\n` });
    await init(
      options(
        "init",
        "--providers=opencode",
        `--catalog=local:${source}`,
        "--all",
        "--json",
      ),
    );
    expect(existsSync(installed())).toBe(true);
    expect(existsSync(marker)).toBe(false);
    expect(result().installed).toEqual([id]);
  });

  it("reports and applies a binary-only update, preserving adapter provenance and the previous binary", async () => {
    await install();
    const before = text(lockPath);
    const old = entry(),
      first = installed();
    fixture("1.1.0");
    fetchMock.mockClear();
    expect(await checkPlugin()).toMatchObject({
      ok: true,
      pluginDependencies: [
        {
          status: "outdated",
          installedVersion: "1.0.0",
          latestVersion: version,
        },
      ],
      sourceUpdates: [{ scope: "adapter", status: "up-to-date" }],
    });
    await update(options("update", id, "--dry-run", "--json"));
    expect(result().reports[0].binaries).toEqual([
      { action: "update", command: "demo", from: "1.0.0", to: version },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(text(lockPath)).toBe(before);
    expect(installed()).toBe(first);
    await update(options("update", id, "--json"));
    expect(result()).toMatchObject({
      ok: true,
      pluginDependencies: [{ installedVersion: version, freshness: "current" }],
    });
    expect(entry().source).toEqual(old.source);
    expect(entry().digest).toEqual(old.digest);
    expect(entry().binaries?.demo?.version).toBe(version);
    expect(installed()).not.toBe(first);
    expect(text(first)).toContain("1.0.0");
    expect((await checkPlugin("--offline")).ok).toBe(true);
  });

  it("converts a legacy PATH requirement and adapter together and keeps local edits protected", async () => {
    configure(["demo"]);
    await install();
    expect(fetchMock).not.toHaveBeenCalled();
    configure([requirement]);
    await update(options("update", id, "--json"));
    expect(result().updated).toEqual([id]);
    expect(entry().binaries?.demo?.version).toBe(version);
    expect(existsSync(join(root, ".opencode/plugins/demo.ts"))).toBe(false);
    writeFileSync(join(root, ".agents/plugins/demo.ts"), "my changes");
    fixture("2.0.0");
    fetchMock.mockClear();
    await update(options("update", id, "--json"));
    expect(result().localChanges).toEqual([id]);
    expect(entry().binaries?.demo?.version).toBe("1.0.0");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores a cold cache from frozen pins without looking up latest or falling back to PATH", async () => {
    await install();
    const before = text(lockPath);
    vi.stubEnv("PATH", dirname(installed()));
    vi.stubEnv("XDG_CACHE_HOME", join(base, "other cache"));
    fetchMock.mockClear();
    await sync(options("sync"));
    expect(await checkPlugin("--offline")).toMatchObject({
      ok: false,
      pluginDependencies: [{ status: "missing" }],
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await sync(options("sync", "--install"));
    await sync(options("sync", "--install"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toContain(
      "releases/download/v1.0.0/native.tar.gz",
    );
    expect(text(lockPath)).toBe(before);
    expect(installed()).toContain("other cache");
  });

  it("skips a deselected provider and preserves its pins", async () => {
    await install();
    const lock = readLockfile(root)!;
    lock.providers = ["codex"];
    writeLockfile(root, lock);
    fixture("2.0.0");
    fetchMock.mockClear();
    await sync(options("sync", "--install"));
    await update(options("update", "--json"));
    expect(result()).toMatchObject({ ok: true, skipped: [id] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(entry().binaries?.demo?.version).toBe("1.0.0");
  });

  it("shows a single actionable update for managed binaries in compact reports", async () => {
    vi.stubEnv("NO_COLOR", "1");
    await install();
    fixture("1.1.0");
    const output = () => vi.mocked(console.log).mock.calls.flat().join("\n");
    vi.mocked(console.log).mockClear();
    await check(options("check", id));
    expect(output()).toContain("Binary update available  1.0.0 → 1.1.0");
    expect(output()).toContain("Run: quiver-cli update plugin:demo");
    vi.mocked(console.log).mockClear();
    await check(options("check", id, "--verbose"));
    expect(output()).toContain("Quiver pin 1.0.0");
    expect(output()).not.toContain("installer or package manager");
    vi.mocked(console.log).mockClear();
    await update(options("update", id, "--dry-run"));
    expect(output()).toContain("Would update demo 1.0.0 → 1.1.0");
    expect(output().match(/1\.0\.0 → 1\.1\.0/g)).toHaveLength(1);
    vi.mocked(console.log).mockClear();
    await update(options("update", id));
    expect(output()).toContain("Installed demo 1.0.0 → 1.1.0");
    expect(output()).toContain("1 binary installed");
  });

  it("directs a missing managed binary to sync, even on a host with a PATH installation", async () => {
    await install();
    vi.stubEnv("PATH", dirname(installed()));
    vi.stubEnv("XDG_CACHE_HOME", join(base, "empty-cache"));
    vi.mocked(console.log).mockClear();
    await check(options("check", id, "--offline"));
    const message = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(message).toContain("Binary missing · quiver-cli sync --install");
    expect(message).not.toContain("missing from PATH");
  });

  it("keeps a failed release observation distinct from a current version", async () => {
    await install();
    fetchMock.mockResolvedValueOnce(new Response("", { status: 403 }));
    expect(await checkPlugin()).toMatchObject({
      ok: false,
      complete: false,
      pluginDependencies: [
        { status: "unknown", freshness: "unknown", lockedVersion: version },
      ],
    });
  });

  it("rejects a binary reporting a different release version", async () => {
    bytes = archive({ path: "demo", body: "#!/bin/sh\necho 'demo 9.9.9'\n" });
    await install();
    expect(await checkPlugin("--offline")).toMatchObject({
      ok: false,
      pluginDependencies: [
        {
          status: "incompatible",
          installedVersion: "9.9.9",
          lockedVersion: version,
        },
      ],
    });
  });

  it("declines an unsupported host before downloading an archive", async () => {
    configure([
      {
        ...requirement,
        managed: { assets: { [otherTarget]: "other.tar.gz" } },
      },
    ]);
    await expect(install()).rejects.toThrow("no managed release asset");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(entry()).toBeUndefined();
  });

  it("leaves the previous pin and adapter intact on a failed checksum", async () => {
    await install();
    const before = text(lockPath),
      first = installed();
    writeFileSync(join(source, "plugins/demo.ts"), "new adapter");
    fixture("2.0.0");
    fetchMock
      .mockResolvedValueOnce(Response.json(release()))
      .mockResolvedValueOnce(new Response("corrupt"));
    await update(options("update", id, "--json"));
    expect(result()).toMatchObject({
      ok: false,
      reports: [
        {
          status: "error",
          reason: expect.stringContaining("checksum mismatch"),
        },
      ],
    });
    expect(text(lockPath)).toBe(before);
    expect(installed()).toBe(first);
    expect(text(join(root, ".agents/plugins/demo.ts"))).toContain(
      "withBinaries",
    );
  });

  it("rejects a replaced archive at the same version and an implicit repository change", async () => {
    await install();
    const before = text(lockPath);
    bytes = archive({ path: "demo", body: "replaced" });
    await update(options("update", id, "--json"));
    expect(result().reports[0].reason).toContain("assets changed");
    configure([{ ...requirement, latest: { github: "other/repo" } }]);
    fetchMock.mockClear();
    await update(options("update", id, "--force", "--json"));
    expect(result().reports[0].reason).toContain("managed source changed");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text(lockPath)).toBe(before);
  });

  it.each([
    ["missing", { assets: [] }],
    ["draft", { draft: true }],
    ["prerelease", { prerelease: true }],
    ["unverified", { assets: [{ name: "native.tar.gz", digest: null }] }],
    ["invalid", { tag_name: "../tag" }],
  ])(
    "rejects %s release metadata before installing",
    async (_reason, overrides) => {
      fetchMock.mockResolvedValueOnce(
        Response.json({ ...release(), ...overrides }),
      );
      await expect(install()).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(entry()).toBeUndefined();
    },
  );

  it.each([
    [{ path: "../demo", body: "escape" }],
    [{ path: "demo", type: "SymbolicLink", linkpath: "/tmp/example" }],
    [{ path: "demo", type: "Link", linkpath: "other" }],
    [
      { path: "demo", body: "a" },
      { path: "demo", body: "b" },
    ],
    [{ path: "other", body: "wrong file" }],
  ] as const)(
    "does not extract an unsafe or ambiguous binary: %j",
    async (...entries) => {
      bytes = archive(...entries);
      await expect(install()).rejects.toThrow();
      expect(existsSync(join(cache, "quiver/binaries"))).toBe(false);
      expect(entry()).toBeUndefined();
    },
  );

  it("rejects invalid pin metadata and executable or archive names", async () => {
    await install();
    const lock = JSON.parse(text(lockPath));
    lock.entries[id].binaries.demo.assets[hostTarget].digest = "sha256:bad";
    writeFileSync(lockPath, JSON.stringify(lock));
    expect(entry).toThrow("SHA-256");
    for (const invalid of [
      { ...requirement, command: "../demo" },
      { ...requirement, latest: undefined },
      {
        ...requirement,
        managed: { assets: { [hostTarget]: "../../tool.tar.gz" } },
      },
      { ...requirement, managed: { assets: { invalid: "tool.tar.gz" } } },
    ])
      expect(() => validatePluginRequirements([invalid])).toThrow();
    expect(() => validatePluginRequirements([requirement, "demo"])).toThrow(
      "duplicates",
    );
  });

  it("refuses symlinked cache parents and altered executables", async () => {
    mkdirSync(cache);
    symlinkSync(base, join(cache, "quiver"), "dir");
    await expect(install()).rejects.toThrow("symlinked parent");
    rmSync(join(cache, "quiver"));
    await add(options("add", id, "--json"));
    writeFileSync(installed(), "#!/bin/sh\necho 'demo 9.0.0'\n");
    expect(installed).toThrow("damaged binary cache");
    expect(await checkPlugin("--offline")).toMatchObject({
      ok: false,
      pluginDependencies: [{ status: "unknown" }],
    });
  });
});

describe("passive OpenCode notices", () => {
  it("shares one 24h check across concurrent clients and never moves pins", async () => {
    await install();
    const before = text(lockPath);
    fixture("1.2.0");
    fetchMock.mockClear();
    const notify = vi.fn();
    await Promise.all([
      notifyManagedUpdates(root, id, notify),
      notifyManagedUpdates(root, id, notify),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      "demo 1.0.0 → 1.2.0. Run quiver-cli update plugin:demo.",
    );
    fixture("1.3.0");
    await notifyManagedUpdates(root, id, notify);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await checkPlugin()).pluginDependencies[0].latestVersion).toBe(
      "1.3.0",
    );
    const dir = join(cache, "quiver/release-checks");
    utimesSync(join(dir, readdirSync(dir)[0]!), 1, 1);
    await notifyManagedUpdates(root, id, notify);
    expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("1.3.0"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(text(lockPath)).toBe(before);
  });

  it("suggests the project-pinned CLI when pnpm manages the setup", async () => {
    await install();
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(join(root, "node_modules/.bin/quiver-cli"), "");
    writeFileSync(join(root, "pnpm-lock.yaml"), "");
    fixture("2.0.0");
    const notify = vi.fn();
    await notifyManagedUpdates(root, id, notify);
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining("pnpm exec quiver-cli update plugin:demo"),
    );
  });

  it("is silent on CI, opt out and network failures, including subsequent starts", async () => {
    await install();
    fetchMock.mockClear();
    const notify = vi.fn();
    for (const name of ["CI", "QUIVER_NO_UPDATE_NOTIFIER"]) {
      vi.stubEnv(name, "1");
      await notifyManagedUpdates(root, id, notify);
      vi.stubEnv(name, "");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await notifyManagedUpdates(root, id, notify);
    await notifyManagedUpdates(root, id, notify);
    expect(notify).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
