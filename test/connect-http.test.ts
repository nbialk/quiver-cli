import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

import { jsonDigest } from "../src/catalog/digest.js";
import { parse } from "../src/cli.js";
import { connect } from "../src/commands/connect.js";
import { emptyLockfile, writeLockfile } from "../src/lockfile/io.js";

it("verifies the configured endpoint with a real MCP handshake, never calls a tool or records a snapshot", async () => {
  const project = mkdtempSync(join(tmpdir(), "quiver-connect-http-"));
  const originalExitCode = process.exitCode;
  const rpc: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    if (req.headers.authorization !== "Bearer test-only-key") {
      res.writeHead(401).end("private diagnostic");
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      rpc.push(method);
      if (id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const result = method === "initialize" ? {
        protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "test-server", version: "1.0" },
      } : { tools: [{ name: "example", inputSchema: { type: "object" }, description: "private tool" }] };
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  try {
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", done);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    const definition = {
      transport: "http", url: `http://127.0.0.1:${address.port}/mcp`, oauth: false,
      headers: { Authorization: "Bearer ${QUIVER_CONNECT_TEST_KEY}" },
    };
    const lock = emptyLockfile(`local:${project}`);
    lock.providers = ["opencode"];
    lock.entries["mcp:demo"] = {
      type: "mcp", configDigest: jsonDigest(definition), tools: null, toolsFetchedAt: null, transport: "http",
      source: { kind: "local", root: project, path: "", digest: jsonDigest(definition) },
    };
    mkdirSync(join(project, ".agents"));
    writeFileSync(join(project, ".agents/config.json"), JSON.stringify({ mcpServers: { demo: definition } }));
    writeLockfile(project, lock);
    const before = readFileSync(join(project, "quiver.lock"), "utf8");
    vi.stubEnv("QUIVER_CONNECT_TEST_KEY", undefined);
    vi.stubEnv("XDG_CONFIG_HOME", join(project, "preferences"));
    const options = { ...parse(["connect", "demo", "--verify", "--json"]).options, targetRoot: project };
    writeFileSync(join(project, ".env.local"), "QUIVER_CONNECT_TEST_KEY=test-only-key\nXDG_CONFIG_HOME=wrong\n");
    await connect(options);
    expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
      ok: true, verification: { status: "verified", toolCount: 1 },
    });
    expect(rpc).toContain("initialize");
    expect(rpc).toContain("tools/list");
    expect(rpc).not.toContain("tools/call");
    expect(process.env.QUIVER_CONNECT_TEST_KEY).toBeUndefined();
    expect(process.env.XDG_CONFIG_HOME).toBe(join(project, "preferences"));
    writeFileSync(join(project, ".env.local"), "QUIVER_CONNECT_TEST_KEY=rejected-test-key\n");
    await connect(options);
    expect(JSON.parse(log.mock.calls[1]![0])).toMatchObject({ ok: false, verification: { status: "authorization-required" } });
    expect(process.exitCode).toBe(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/test-only-key|rejected-test-key|private diagnostic|private tool/);
    expect(readFileSync(join(project, "quiver.lock"), "utf8")).toBe(before);
  } finally {
    server.close();
    server.closeAllConnections();
    log.mockRestore();
    vi.unstubAllEnvs();
    process.exitCode = originalExitCode;
    rmSync(project, { recursive: true, force: true });
  }
});
