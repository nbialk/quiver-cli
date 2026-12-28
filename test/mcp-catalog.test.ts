import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parse, run } from "../src/cli.js";
import { builtinMcps } from "../src/catalog/builtin.js";
import { validateMcpServer } from "../src/catalog/discover.js";
import { personalCatalogRoot, personalSelection } from "../src/catalog/personal.js";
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

describe("available and built-in MCP definitions", () => {
  const expectedMcps = [
    "calendar", "context7", "drive", "excalidraw", "github", "gmail", "langfuse", "langfuse-docs",
    "linear", "neon", "notion", "playwright", "posthog", "sentry", "slack", "vercel",
  ];

  it("previews all defaults before init without reading a remote catalog or writing files", async () => {
    const report = await result("available", "--type=mcp");
    expect(report.count).toBe(expectedMcps.length);
    expect(report.mcp.map((item: { name: string }) => item.name)).toEqual(expectedMcps);
    expect(report.mcp.filter((m: { authMethod: string }) => m.authMethod.startsWith("oauth"))).toHaveLength(12);
    expect(report.mcp).toContainEqual(expect.objectContaining({
      id: "mcp:github", source: "builtin", add: "quiver-cli add mcp:github", connect: "quiver-cli connect mcp:github",
    }));
    expect(report.skills).toEqual([]);
    for (const item of builtinMcps()) validateMcpServer(item.server);
    const preview = await result("connect", "mcp:calendar");
    expect(preview).toMatchObject({ installed: false, auth: "OAuth · registered client" });
    expect(JSON.stringify(preview.steps)).toContain("init --empty");
    expect(readdirSync(project)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(introspect).not.toHaveBeenCalled();
  });

  it("shares discovery between available and add, excluding unsupported, installed, disabled and occupied IDs", async () => {
    const catalog = join(dir, "catalog");
    mkdirSync(join(catalog, "commands"), { recursive: true });
    writeFileSync(join(catalog, "commands/sample.md"), "sample");
    writeFileSync(join(catalog, "plugin.ts"), "throw new Error('do not run');");
    writeFileSync(join(catalog, "config.json"), JSON.stringify({
      plugins: { test: { provider: "opencode", sourcePath: "plugin.ts" } },
      mcpServers: {
        demo: { transport: "http", url: "https://demo.example/mcp" },
        other: { transport: "stdio", command: "never-launch" },
        occupied: { transport: "http", url: "https://catalog.example/mcp" },
      },
    }));
    writeFileSync(join(catalog, "catalog.json"), JSON.stringify({
      version: 1, skills: { remote: { source: "github:missing/skill", description: "Not fetched" } },
    }));
    await init("--providers=claude");
    const lock = readLockfile(project)!;
    lock.catalog.source = `local:${catalog}`;
    writeLockfile(project, lock);
    write(".agents/config.json", { mcpServers: { OCCUPIED: { transport: "http", url: "https://edited.example" } } });
    expect(await result("add", "mcp:demo")).toMatchObject({ added: ["mcp:demo"] });
    await invoke("disable", "mcp:demo");
    await invoke("add", "mcp:demo");
    expect(ui.info).toHaveBeenLastCalledWith(expect.stringContaining("quiver-cli enable mcp:demo"));
    const before = state();
    const report = await result("available");
    expect(report).toMatchObject({ count: 3, plugins: [], skills: [{ id: "skill:remote" }],
      commands: [{ id: "command:sample" }], mcp: [{ id: "mcp:other", source: "catalog" }] });
    expect((await result("available", "--type=command")).count).toBe(1);
    expect(await invoke("available", "--type=plugin")).toContain("Nothing left");
    expect(state()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
    expect(introspect).not.toHaveBeenCalled();
    expect((await result("connect", "demo", "--verify")).verification.status).toBe("disabled");
    expect(introspect).not.toHaveBeenCalled();
  });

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
    const preview = await result("available");
    expect(preview.mcp).toHaveLength(expectedMcps.length);
    expect(preview.commands).toHaveLength(1);
    const initialized = await result("init", "--all", "--providers=opencode");
    expect(initialized.installed).toHaveLength(expectedMcps.length + 1);
    const lock = readLockfile(project)!;
    expect(lock.entries["mcp:gmail"]!.source.kind).toBe("builtin");
    expect(lock.entries["command:demo"]!.source.kind).toBe("github");
    expect(json(".agents/config.json").mcpServers.gmail.url).toBe("https://gmailmcp.googleapis.com/mcp/v1");
    expect((await result("available")).count).toBe(0);
    expect(introspect).not.toHaveBeenCalled();
  });

  it("uses the CLI as the source for typed MCP adds and updates without a catalog lookup", async () => {
    await init();
    const before = state();
    const report = await result("available", "--type=mcp");
    expect(report.count).toBe(expectedMcps.length);
    expect(state()).toEqual(before);
    expect(await result("add", "mcp:context7")).toMatchObject({ added: ["mcp:context7"] });
    const installed = readLockfile(project)!.entries["mcp:context7"]!;
    expect(installed.source).toMatchObject({ kind: "builtin", version: expect.any(String), digest: expect.stringMatching(/^sha256:/) });
    expect((await result("available", "--type=mcp")).count).toBe(expectedMcps.length - 1);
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
    ["available", "--type=unknown"], ["available", "--all"], ["connect"], ["connect", "one", "two"],
    ["available", "--personal", "--type=plugin"], ["add", "--personal", "--all"], ["init", "--personal"],
    ["add", "skill:hello", "--personal"], ["check", "--personal"], ["list", "--verify"],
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

describe("MCP connection guide", () => {
  it("suggests the right sign-in for the chosen clients and detects provider drift without probing", async () => {
    await init();
    await invoke("add", "mcp:linear");
    expect(ui.info).toHaveBeenCalledWith(expect.stringContaining("quiver-cli connect mcp:linear"));
    const before = state();
    const output = await invoke("connect", "linear");
    expect(output).toContain("/mcps → linear");
    expect(output).toContain("/mcp → linear");
    expect(output).toContain("codex mcp login linear");
    expect(output).toContain("Live status unknown");
    expect((await result("connect", "linear")).providers.map((p: { status: string }) => p.status))
      .toEqual(["configured", "configured", "configured"]);
    write(".mcp.json", { mcpServers: { linear: { url: "https://wrong.example" } } });
    expect(await invoke("connect", "linear")).toContain(".mcp.json is out-of-sync");
    expect(await result("inspect", "linear")).toMatchObject({ auth: "OAuth", connect: "quiver-cli connect mcp:linear" });
    expect((await result("list")).mcp[0].auth).toBe("OAuth");
    expect(state()).toEqual(before);
    expect(readOpencodeStatuses).not.toHaveBeenCalled();
    expect(introspect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports an HTTP verification separately from same-name status and cached tools", async () => {
    await init("--providers=opencode");
    await result("add", "mcp:linear");
    const before = state();
    vi.mocked(introspect).mockResolvedValueOnce({ ok: false, authRequired: true, reason: "secret diagnostic" });
    vi.mocked(readOpencodeStatuses).mockReturnValueOnce(new Map([["linear", "connected"]]));
    const failed = await result("connect", "linear", "--verify", "--opencode-status");
    expect(failed).toMatchObject({ ok: false, verification: { status: "authorization-required" },
      opencodeStatus: { sameNameStatus: "connected", endpointVerified: false } });
    expect(process.exitCode).toBe(1);
    expect(JSON.stringify(failed)).not.toMatch(/secret diagnostic|→ sign in/);
    vi.mocked(introspect).mockResolvedValueOnce({ ok: true, tools: [{ name: "test", description: "do not show", inputSchema: {} }] });
    const success = await result("connect", "mcp:linear", "--verify");
    expect(success).toMatchObject({ ok: true, verification: { status: "verified", toolCount: 1 } });
    expect(JSON.stringify(success)).not.toContain("do not show");
    expect(state()).toEqual(before);
  });

  it("never launches local servers and does not probe an uninstalled HTTP server", async () => {
    await init();
    expect((await result("connect", "gmail", "--verify")).verification.status).toBe("not-installed");
    await result("add", "mcp:github");
    const guide = await result("connect", "github", "--verify");
    expect(guide).toMatchObject({ ok: false, auth: "OAuth · browser", verification: { status: "stdio" } });
    expect(JSON.stringify(guide)).toContain("github-mcp-server");
    expect(introspect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("guides app registration and emits only native references for confidential clients", async () => {
    await init();
    vi.stubEnv("GOOGLE_MCP_CLIENT_SECRET", "private-secret");
    await result("add", "mcp:gmail");
    const guide = await invoke("connect", "gmail");
    expect(guide).toContain("GOOGLE_MCP_CLIENT_SECRET is set");
    expect(guide).toContain("Set GOOGLE_MCP_CLIENT_ID");
    expect(guide).toContain("http://127.0.0.1:19876/callback");
    expect(guide).toContain("claude mcp add --scope local");
    expect(guide).toContain("codex mcp add gmail");
    expect(json("opencode.json").mcp.servers.gmail.oauth).toMatchObject({
      client_id: "{env:GOOGLE_MCP_CLIENT_ID}", client_secret: "{env:GOOGLE_MCP_CLIENT_SECRET}",
      scope: "https://www.googleapis.com/auth/gmail.readonly",
    });
    expect(existsSync(join(project, ".mcp.json"))).toBe(false);
    expect(existsSync(join(project, ".codex/config.toml"))).toBe(false);
    expect([guide, contents("opencode.json"), ...state()].join("")).not.toContain("private-secret");
  });

  it("sets up Google Drive search and reading in OpenCode with a refreshable, read-only grant", async () => {
    await init("--providers=opencode");
    const url = "https://drivemcp.googleapis.com/mcp/v1";
    const preview = await result("connect", "drive");
    expect(preview).toMatchObject({
      id: "mcp:drive", installed: false, authMethod: "oauth-client", detail: url,
      docs: "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server",
    });
    expect(JSON.stringify(preview.steps)).toContain("Drive MCP API");
    expect(await result("add", "mcp:drive")).toMatchObject({ added: ["mcp:drive"] });
    expect(readLockfile(project)!.entries["mcp:drive"]!.source.kind).toBe("builtin");
    expect(json("opencode.json").mcp.servers.drive).toEqual({
      type: "remote", url,
      oauth: {
        client_id: "{env:GOOGLE_MCP_CLIENT_ID}", client_secret: "{env:GOOGLE_MCP_CLIENT_SECRET}",
        scope: "https://www.googleapis.com/auth/drive.readonly offline_access",
        callback_port: 19876, redirect_uri: "http://127.0.0.1:19876/callback",
      },
    });
    vi.mocked(readOpencodeStatuses).mockReturnValueOnce(new Map([["drive", "needs_auth"]]));
    const guide = await invoke("connect", "drive", "--opencode-status");
    expect(guide).toContain("/mcps → drive");
    expect(guide).toContain("OpenChamber: MCP → drive → Sign in or Authorize");
    expect(fetch).not.toHaveBeenCalled();
    expect(introspect).not.toHaveBeenCalled();
  });

  it.each(["gmail", "drive"])("preserves an existing %s client registration without copying it", async name => {
    await init("--providers=opencode");
    mkdirSync(join(dir, "config/opencode"), { recursive: true });
    writeFileSync(join(dir, "user-settings.json"), JSON.stringify({ mcp: { servers: { [name]: {
      type: "remote", url: `https://${name}mcp.googleapis.com/mcp/v1`,
      oauth: { client_id: "private-id", client_secret: "private-secret" },
    } } } }));
    symlinkSync(join(dir, "user-settings.json"), join(dir, "config/opencode/opencode.json"));
    const before = await result("connect", name);
    expect(before.providers[0].status).toBe("user-configured");
    expect(JSON.stringify(before)).not.toMatch(/private-id|private-secret|Set GOOGLE_MCP/);
    await result("add", `mcp:${name}`);
    expect(existsSync(join(project, "opencode.json"))).toBe(false);
    expect((await result("connect", name)).providers[0].status).toBe("user-configured");
    expect(state().join("")).not.toMatch(/private-id|private-secret/);
  });

  it("checks required variables and never prints or writes resolved secret values", async () => {
    await init();
    await result("add", "mcp:langfuse");
    expect((await result("connect", "langfuse", "--verify")).verification.status).toBe("missing-environment");
    expect(introspect).not.toHaveBeenCalled();
    writeFileSync(join(project, ".env.local"), "LANGFUSE_SECRET_KEY=local-file-secret\n");
    const fromFile = await invoke("connect", "langfuse");
    expect(fromFile).toContain("LANGFUSE_SECRET_KEY is set in .env.local for direct Quiver checks");
    expect(fromFile).not.toContain("local-file-secret");
    vi.stubEnv("LANGFUSE_SECRET_KEY", "local-secret");
    await invoke("sync");
    expect(json(".mcp.json").mcpServers.langfuse).toEqual({
      type: "http", url: "https://cloud.langfuse.com/api/public/mcp",
      headers: { Authorization: "Bearer ${LANGFUSE_SECRET_KEY}" },
    });
    expect(contents(".codex/config.toml")).toContain('bearer_token_env_var = "LANGFUSE_SECRET_KEY"');
    expect(json("opencode.json").mcp.servers.langfuse.oauth).toBe(false);
    vi.mocked(introspect).mockResolvedValueOnce({ ok: true, tools: [] });
    const guide = await result("connect", "langfuse", "--verify");
    expect(introspect).toHaveBeenCalledWith(expect.objectContaining({ headers: { Authorization: "Bearer local-secret" } }), expect.anything());
    expect([JSON.stringify(guide), ...state(), contents(".mcp.json"), contents("opencode.json"),
      contents(".codex/config.toml"), contents(".env.local.example")].join("")).not.toContain("local-secret");
  });
  it("does not mistake a legacy Basic header or a custom endpoint for a new OAuth profile", async () => {
    await init();
    await result("add", "mcp:langfuse");
    const local = json(".agents/config.json");
    local.mcpServers.langfuse.headers.Authorization = "Basic ${OLD_TOKEN}";
    write(".agents/config.json", local);
    const guide = await invoke("connect", "langfuse");
    expect(guide).toContain("Basic auth");
    expect(guide).toContain("OLD_TOKEN_HEADER");
    expect(guide).not.toMatch(/Bearer prefix|codex mcp login/);
    local.mcpServers.langfuse.url = "https://user:private@example.test/mcp?token=redacted";
    write(".agents/config.json", local);
    for (const output of [await invoke("connect", "langfuse"), await invoke("inspect", "langfuse", "--json"), await invoke("list", "--json")]) {
      expect(output).not.toMatch(/user:private|token=redacted|langfuse\.com/);
    }
  });
});

describe("personal MCPs", () => {
  beforeEach(async () => {
    execFileSync("git", ["init", "-q"], { cwd: project });
    mkdirSync(personalCatalogRoot(), { recursive: true });
    writeFileSync(join(personalCatalogRoot(), "config.json"), JSON.stringify({
      mcpServers: { privateDemo: { transport: "http", url: "https://private.example/mcp", oauth: {} } },
    }));
    await init();
  });

  it("opts in per worktree, survives sync, and keeps the project lock and config unchanged", async () => {
    const before = state();
    expect(JSON.stringify(await result("available", "--type=mcp"))).not.toContain("privateDemo");
    expect(await result("available", "--personal")).toMatchObject({ count: 1, mcp: [{ name: "privateDemo" }] });
    mkdirSync(join(project, ".opencode/skills"), { recursive: true });
    writeFileSync(join(project, ".opencode/skills/unrelated"), "local content");
    const added = await result("add", "mcp:privateDemo", "--personal");
    expect(added).toMatchObject({ ok: true, installed: true, changed: true });
    expect(contents(".opencode/skills/unrelated")).toBe("local content");
    expect((await result("add", "mcp:privateDemo", "--personal")).changed).toBe(false);
    expect(state()).toEqual(before);
    expect((await result("available", "--personal")).count).toBe(0);
    expect((await result("list", "--personal")).mcp[0].name).toBe("privateDemo");
    expect((await result("list")).mcp).toEqual([]);
    expect((await result("connect", "privateDemo", "--personal")).installed).toBe(true);
    expect((await result("connect", "privateDemo")).ok).toBe(false);
    rmSync(join(project, ".mcp.json"));
    await invoke("sync");
    expect(state()).toEqual(before);
    for (const path of [".mcp.json", ".codex/config.toml", "opencode.json"]) {
      expect(contents(path)).toContain("https://private.example/mcp");
    }
    expect(personalSelection(dir)).toEqual([]);
    expect((await result("remove", "mcp:privateDemo", "--personal")).installed).toBe(false);
    expect(personalSelection(project)).toEqual([]);
    expect(existsSync(join(project, ".mcp.json"))).toBe(false);
    expect(state()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["tracked", "not ignored"])("refuses a provider file that is %s and rolls back the private selection", async mode => {
    write("opencode.json", { local: "content" });
    if (mode === "tracked") execFileSync("git", ["add", "-f", "opencode.json"], { cwd: project });
    else writeFileSync(join(project, ".gitignore"), "");
    const before = state();
    expect(await result("add", "mcp:privateDemo", "--personal")).toMatchObject({
      ok: false, error: { message: expect.stringContaining("untracked and ignored") },
    });
    expect(personalSelection(project)).toEqual([]);
    expect(json("opencode.json")).toEqual({ local: "content" });
    expect(state()).toEqual(before);
  });

  it("rejects treating the private catalog as an ordinary source", async () => {
    await expect(resolver.resolveCatalog(`local:${personalCatalogRoot()}`)).rejects.toThrow("--personal");
    await result("add", "mcp:linear");
    const before = state();
    expect((await result("update", "mcp:linear", `--source=local:${personalCatalogRoot()}`)).ok).toBe(false);
    expect(state()).toEqual(before);
  });

  it("keeps personal catalog entries out of --all and rejects shared name collisions", async () => {
    const root = join(dir, "public");
    mkdirSync(root);
    writeFileSync(join(root, "config.json"), JSON.stringify({
      mcpServers: { publicDemo: { transport: "http", url: "https://public.example/mcp" } },
    }));
    const lock = readLockfile(project)!;
    lock.catalog.source = `local:${root}`;
    writeLockfile(project, lock);
    expect(await result("add", "--all")).toMatchObject({ added: ["mcp:publicDemo"] });
    expect(state().join("")).not.toContain("privateDemo");
    expect(personalSelection(project)).toEqual([]);
    writeFileSync(join(personalCatalogRoot(), "config.json"), JSON.stringify({
      mcpServers: { PUBLICDEMO: { transport: "http", url: "https://private.example/mcp" } },
    }));
    expect((await result("available", "--personal")).count).toBe(0);
    expect((await result("add", "mcp:PUBLICDEMO", "--personal")).ok).toBe(false);
    expect(personalSelection(project)).toEqual([]);
  });
});
