import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import TOML from "@iarna/toml";

import { matchingPreset } from "../catalog/builtin.js";
import { jsonDigest } from "../catalog/digest.js";
import type { McpServer } from "../catalog/discover.js";
import type { Provider } from "../lockfile/schema.js";
import { assertSafeMutationPath } from "../path.js";
import { mcpFiles, providerServer } from "./mcp.js";

const readSettings = (path: string) => {
  // User dotfiles are often symlinks. Project paths are separately checked
  // for symlinks before calling this reader.
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.nlink !== 1) return;
  const text = readFileSync(path, "utf8");
  return path.endsWith(".toml") ? TOML.parse(text) : JSON.parse(text);
};

// Inspect just the selected entry. A file's existence, a same-named server
// or an old tool snapshot alone cannot establish that it is connected.
export const projectConfiguration = (root: string, provider: Provider, name: string, server: McpServer) => {
  const expected = providerServer(server, provider);
  if (!expected) return "client-managed";
  const path = resolve(root, mcpFiles[provider]);
  try {
    assertSafeMutationPath(root, path, "MCP configuration");
    const data = readSettings(path);
    if (!data) return "missing";
    const servers = provider === "codex" ? data.mcp_servers
      : provider === "claude" ? data.mcpServers : data.mcp?.servers ?? data.mcp;
    if (!servers || !Object.hasOwn(servers, name)) return "missing";
    return jsonDigest(servers[name]) === jsonDigest(expected) ? "configured" : "out-of-sync";
  } catch {
    return "unreadable";
  }
};

// Only report registration metadata. Never copy client credentials into the
// project, inspect tokens, or expose another account's URL in diagnostics.
export const userConfiguration = (root: string, provider: Provider, name: string, server: McpServer) => {
  try {
    const home = homedir();
    const path = provider === "opencode"
      ? resolve(process.env.XDG_CONFIG_HOME || resolve(home, ".config"), "opencode/opencode.json")
      : provider === "codex" ? resolve(process.env.CODEX_HOME || resolve(home, ".codex"), "config.toml")
      : resolve(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json");
    const data = readSettings(path);
    if (!data) return "unknown";
    const entry = provider === "opencode" ? (data.mcp?.servers ?? data.mcp)?.[name]
      : provider === "codex" ? data.mcp_servers?.[name]
      : data.projects?.[realpathSync(root)]?.mcpServers?.[name] ?? data.mcpServers?.[name];
    if (!entry || typeof entry !== "object") return "unknown";
    if (entry.disabled === true || entry.enabled === false) return "disabled";
    if (server.transport === "stdio") {
      if (name === "github" && matchingPreset(name, server) && /^https:\/\/api\.githubcopilot\.com\/mcp\/?$/.test(entry.url)) {
        return "hosted-github";
      }
      return jsonDigest(entry) === jsonDigest(providerServer(server, provider)) ? "configured" : "different";
    }
    if (entry.url !== server.url) return "different";
    if (server.oauth && (entry.oauth === false ||
        Object.keys(entry.headers ?? {}).some(key => key.toLowerCase() === "authorization"))) return "different";
    if (server.oauth && server.oauth.clientIdEnv) {
      if (!entry.oauth?.client_id && !entry.oauth?.clientId) return "registration-missing";
      if (server.oauth.clientSecretEnv && provider !== "claude" && !entry.oauth.client_secret) {
        return "registration-missing";
      }
    }
    return "configured";
  } catch {
    // User config is optional. Unknown syntax or credentials held elsewhere
    // give us no evidence either way.
    return "unknown";
  }
};
