import { matchingPreset } from "../catalog/builtin.js";
import type { HttpServer, McpServer } from "../catalog/discover.js";

const labels = {
  "oauth-browser": "OAuth · browser",
  "oauth-client": "OAuth · registered client",
  oauth: "OAuth",
  bearer: "Bearer token",
  basic: "Basic auth",
  authorization: "Authorization header",
  headers: "HTTP headers",
  environment: "Local environment",
  none: "No MCP login",
  unknown: "Server-defined",
};

export const authMethod = (name: string, server: McpServer): keyof typeof labels => {
  const preset = matchingPreset(name, server);
  if (server.transport === "stdio") {
    if (preset && name === "github") return "oauth-browser";
    return server.env && Object.keys(server.env).length ? "environment" : "none";
  }
  const auth = Object.entries(server.headers ?? {}).find(([k]) => k.toLowerCase() === "authorization")?.[1];
  if (/^Bearer /i.test(auth ?? "")) return "bearer";
  if (/^Basic /i.test(auth ?? "")) return "basic";
  if (auth !== undefined) return "authorization";
  if (server.oauth && server.oauth.clientIdEnv) return "oauth-client";
  if (server.oauth || (server.oauth !== false && preset?.server.transport === "http" && preset.server.oauth)) {
    return "oauth";
  }
  if (Object.keys(server.headers ?? {}).length) return "headers";
  if (preset || server.oauth === false || server.url === "https://mcp.context7.com/mcp") return "none";
  return "unknown";
};

export const authLabel = (name: string, server: McpServer): string => labels[authMethod(name, server)];

// Old catalogs leave OAuth implicit. Never send provider credentials to
// public endpoints, explicit header schemes or OAuth-disabled servers.
export const canUseOAuth = (name: string, server: McpServer): server is HttpServer => {
  if (server.transport !== "http") return false;
  const method = authMethod(name, server);
  return method === "oauth" || method === "oauth-client" || method === "unknown";
};

// Do not echo header values, query strings, userinfo, or arbitrary command
// arguments in discovery and diagnostic output.
export const safeDetail = (name: string, server: McpServer): string => {
  if (server.transport === "stdio") return matchingPreset(name, server)
    ? [server.command, ...(server.args ?? [])].join(" ") : server.command;
  try {
    const url = new URL(server.url);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.origin + (url.pathname === "/" ? "" : url.pathname);
    }
  } catch { /* An unresolved environment reference is not an endpoint. */ }
  return "Configured HTTP endpoint";
};
