import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parse, run } from "../src/cli.js";
import { builtinMcps } from "../src/catalog/builtin.js";
import { validateMcpServer } from "../src/catalog/discover.js";
import * as resolver from "../src/catalog/resolve.js";
import { readLockfile, writeLockfile } from "../src/lockfile/io.js";
import { introspect } from "../src/mcp/introspect.js";
import { readOpencodeStatuses } from "../src/mcp/opencode-status.js";
import * as ui from "../src/ui/prompts.js";

vi.mock("../src/mcp/introspect.js", () => ({ introspect: vi.fn() }));
vi.mock("../src/mcp/opencode-status.js", () => ({ readOpencodeStatuses: vi.fn() }));

let dir: string;
let project: string;
const argv = process.argv;
const exitCode = process.exitCode;
const contents = (name: string) => readFileSync(join(project, name), "utf8");
const json = (name: string) => JSON.parse(contents(name));
const write = (name: string, value: unknown) => writeFileSync(join(project, name), JSON.stringify(value));
const state = () => [contents("quiver.lock"), contents(".agents/config.json"), contents(".gitignore")];

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "quiver-mcp-catalog-")));
  project = join(dir, "project");
  mkdirSync(project);
  vi.spyOn(process, "cwd").mockImplementation(() => project);
  vi.stubEnv("HOME", join(dir, "home"));
  vi.stubEnv("XDG_CONFIG_HOME", join(dir, "config"));
  vi.stubEnv("XDG_DATA_HOME", join(dir, "data"));
  vi.stubEnv("CODEX_HOME", join(dir, "codex"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(dir, "claude"));
  vi.stubEnv("QUIVER_NO_UPDATE_NOTIFIER", "1");
  for (const key of ["GOOGLE_MCP_CLIENT_ID", "GOOGLE_MCP_CLIENT_SECRET", "LANGFUSE_SECRET_KEY"]) vi.stubEnv(key, undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(ui, "info").mockResolvedValue(undefined);
  vi.spyOn(ui, "success").mockResolvedValue(undefined);
  vi.spyOn(ui, "step").mockResolvedValue(undefined);
  vi.spyOn(ui, "warn").mockResolvedValue(undefined);
  vi.spyOn(ui, "error").mockResolvedValue(undefined);
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network"));
});

afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const invoke = async (...args: string[]) => {
  vi.mocked(console.log).mockClear();
  process.exitCode = 0;
  process.argv = ["node", "quiver-cli", ...args];
  await run();
  return vi.mocked(console.log).mock.calls.map(call => call[0]).join("\n");
};
const result = async (...args: string[]) => {
  const text = await invoke(...args, "--json");
  expect(console.log).toHaveBeenCalledTimes(1);
  return JSON.parse(text);
};
const init = async (...args: string[]) => {
  expect(await result("init", "--empty", ...args)).toMatchObject({ ok: true, installed: [] });
};

describe("built-in MCP definitions", () => {
  it("replaces the default catalog MCP section once, retaining other entries and their own provenance", async () => {
    const root = join(dir, "catalog");
    mkdirSync(join(root, "commands"), { recursive: true });
    writeFileSync(join(root, "commands/demo.md"), "# Demo");
    writeFileSync(join(root, "config.json"), JSON.stringify({
      mcpServers: { gmail: { transport: "http", url: "https://obsolete.example.com" } },
    }));
    vi.spyOn(resolver, "resolveCatalog").mockResolvedValue({
      source: resolver.DEFAULT_CATALOG_SOURCE, root, resolved: "a".repeat(40),
    });
    const initialized = await result("init", "--all", "--providers=opencode");
    expect(initialized.installed).toHaveLength(16);
    const lock = readLockfile(project)!;
    expect(lock.entries["mcp:gmail"]!.source.kind).toBe("builtin");
    expect(lock.entries["command:demo"]!.source.kind).toBe("github");
    expect(json(".agents/config.json").mcpServers.gmail.url).toBe("https://gmailmcp.googleapis.com/mcp/v1");
    expect(introspect).not.toHaveBeenCalled();
  });

  it("uses the CLI as the source for typed MCP adds and updates without a catalog lookup", async () => {
    await init();
    const before = state();
    expect(await result("add", "mcp:context7")).toMatchObject({ added: ["mcp:context7"] });
    const installed = readLockfile(project)!.entries["mcp:context7"]!;
    expect(installed.source).toMatchObject({ kind: "builtin", version: expect.any(String), digest: expect.stringMatching(/^sha256:/) });
    expect(json(".agents/config.json").mcpServers.context7.url).toBe("https://mcp.context7.com/mcp/oauth");
    expect((await result("update", "mcp:context7", "--dry-run")).upToDate).toEqual(["mcp:context7"]);
    expect(await result("add", "mcp:context7")).toMatchObject({ added: [], alreadyInstalled: ["mcp:context7"] });
    const edited = json(".agents/config.json");
    edited.mcpServers.context7.url = "https://example.test/modified";
    write(".agents/config.json", edited);
    expect((await result("update", "mcp:context7", "--dry-run")).localChanges).toEqual(["mcp:context7"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(introspect).not.toHaveBeenCalled();
  });

  it("only switches an existing source on explicit request and invalidates the old tool snapshot", async () => {
    await init();
    await result("add", "mcp:context7");
    const lock = readLockfile(project)!;
    const entry = lock.entries["mcp:context7"]!;
    if (entry.type !== "mcp") throw new Error();
    entry.source = { kind: "local", root: dir, path: "", digest: entry.configDigest };
    entry.tools = {};
    entry.toolsFetchedAt = "2026-01-01T00:00:00.000Z";
    writeLockfile(project, lock);
    writeFileSync(join(dir, "config.json"), JSON.stringify({
      mcpServers: { context7: { transport: "http", url: "https://mcp.context7.com/mcp" } },
    }));
    expect((await result("update", "mcp:context7")).updated).toEqual(["mcp:context7"]);
    expect(readLockfile(project)!.entries["mcp:context7"]!.source.kind).toBe("local");
    const previous = JSON.stringify({
      $schema: "https://opencode.ai/config.json",
      mcp: { context7: { type: "remote", url: "https://mcp.context7.com/mcp" } },
    }, null, 2) + "\n";
    writeFileSync(join(project, "opencode.json"), previous);
    await invoke("sync");
    expect(contents("opencode.json")).toBe(previous);
    const before = state();
    expect((await result("update", "mcp:context7", "--source=builtin", "--dry-run")).updated).toEqual(["mcp:context7"]);
    expect(state()).toEqual(before);
    expect((await result("update", "mcp:context7", "--source=builtin")).ok).toBe(true);
    expect(json("opencode.json").mcp.servers.context7.url).toBe("https://mcp.context7.com/mcp/oauth");
    expect(readLockfile(project)!.entries["mcp:context7"]).toMatchObject({ source: { kind: "builtin" }, tools: null });
  });

  it.each([
    ["update", "skill:foo", "--source=builtin"],
  ])("rejects ambiguous or unsafe flags %j", (...args) => {
    expect(() => parse(args)).toThrow();
  });

  it.each([
    { clientSecret: "private-value" }, { clientIdEnv: "not a variable" }, { clientSecretEnv: "CLIENT_SECRET" },
    { callbackPort: 0 }, { callbackPort: 65536 }, { scopes: ["scope with spaces"] }, true, [false],
  ])("rejects malformed or inline OAuth settings without disclosing values: %j", (oauth) => {
    expect(() => validateMcpServer({ transport: "http", url: "https://example.test", oauth }))
      .toThrow(/^MCP server\.oauth(?!.*private-value)/);
    expect(() => validateMcpServer({
      transport: "http", url: "https://example.test", oauth: {}, headers: { authorization: "Bearer ${TOKEN}" },
    })).toThrow("cannot combine OAuth");
  });
});
