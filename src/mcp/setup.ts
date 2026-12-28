import { matchingPreset } from "../catalog/builtin.js";
import type { HttpServer, McpServer } from "../catalog/discover.js";
import type { Provider } from "../lockfile/schema.js";
import { hasCommand } from "../plugins/check.js";
import { collectEnvVars, loadEnvLocal } from "../secrets/interpolate.js";
import { codexHeader } from "../providers/mcp.js";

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

export const loginHint = (provider: Provider, name: string): string => {
  switch (provider) {
    case "opencode":
      return `OpenCode: /mcps → ${name} → sign in · OpenChamber: MCP → ${name} → Sign in or Authorize`;
    case "claude": return `Claude Code: /mcp → ${name} → Authenticate`;
    case "codex": return `Codex: codex mcp login ${name}`;
  }
};

export const setupHint = (name: string, server: McpServer, providers: readonly Provider[]): string => {
  const method = authMethod(name, server);
  if (server.transport === "stdio") {
    if (!hasCommand(server.command)) return `Install ${server.command} on PATH`;
    return method === "oauth-browser" ? "Authorize in your browser on first tool use" : "Start it from your MCP client";
  }
  if (server.oauth && server.oauth.clientIdEnv) return "Check your OAuth registration and callback";
  const variables = collectEnvVars(server);
  if (variables.length) return `Client environment: ${variables.join(", ")}`;
  if (method === "oauth") return providers.map(p => loginHint(p, name)).join(" · ");
  return "Open the server in your MCP client to check its tools";
};

export const setupSummary = (name: string, server: McpServer, providers: readonly Provider[]): string =>
  `${name} · ${authLabel(name, server)} · ${setupHint(name, server, providers)}\n  Setup: quiver-cli connect mcp:${name}`;

export interface SetupStep {
  state: "done" | "todo" | "info";
  text: string;
}

export const prerequisiteSteps = (
  root: string, name: string, server: McpServer, providers: readonly Provider[],
): SetupStep[] => {
  const steps: SetupStep[] = [];
  const preset = matchingPreset(name, server);
  if (preset?.setup && authMethod(name, preset.server) === authMethod(name, server)) {
    steps.push({ state: "info", text: preset.setup });
  }
  if (server.transport === "stdio") {
    if (hasCommand(server.command)) steps.push({ state: "done", text: `${server.command} found on PATH` });
    else steps.push({ state: "todo", text: `Install ${server.command} on PATH` +
      (preset && name === "github" ? " from https://github.com/github/github-mcp-server/releases" : "") });
    if (preset && name === "github" && process.env.GITHUB_PERSONAL_ACCESS_TOKEN) {
      steps.push({ state: "info", text: "GITHUB_PERSONAL_ACCESS_TOKEN takes precedence. Unset it in the server environment for OAuth." });
    }
  }
  const directVariables = collectEnvVars(server);
  const variables = new Set(directVariables);
  if (server.transport === "http") {
    if (server.oauth) {
      if (server.oauth.clientIdEnv) variables.add(server.oauth.clientIdEnv);
      if (server.oauth.clientSecretEnv && providers.some(p => p !== "claude")) variables.add(server.oauth.clientSecretEnv);
    }
    if (providers.includes("codex")) {
      for (const [key, value] of Object.entries(server.headers ?? {})) {
        const header = codexHeader(key, value);
        if (header.fullHeader && header.env) {
          variables.add(header.env);
          const prefix = /^Basic /i.test(value) ? "the Basic prefix" : "its prefix";
          steps.push({ state: "info", text: `Codex reads the full ${key} value including ${prefix} from ${header.env}.` });
        }
      }
    }
  }
  const local = directVariables.length ? loadEnvLocal(root) : undefined;
  for (const variable of variables) {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(variable)) continue;
    if (!process.env[variable] && directVariables.includes(variable) && local?.[variable]?.trim()) {
      steps.push({ state: "done", text: `${variable} is set in .env.local for direct Quiver checks` });
    }
    steps.push(process.env[variable]?.trim()
      ? { state: "done", text: `${variable} is set in this shell (value not tested)` }
      : { state: "todo", text: `Set ${variable} in the environment used to launch ${providers.join(", ")}` });
  }
  return steps;
};

export const registrationSteps = (provider: Provider, name: string, server: McpServer): SetupStep[] => {
  if (server.transport !== "http" || !server.oauth || !server.oauth.clientIdEnv) return [];
  const { clientIdEnv, clientSecretEnv, callbackPort } = server.oauth;
  const steps: SetupStep[] = [];
  if (callbackPort && provider !== "codex") {
    const host = provider === "claude" ? "localhost" : "127.0.0.1";
    steps.push({ state: "info", text: `${provider}: register http://${host}:${callbackPort}/callback with your OAuth app.` });
  }
  if (provider === "opencode") {
    if (server.oauth.scopes?.length) {
      steps.push({ state: "info", text: `OpenCode OAuth scopes: ${server.oauth.scopes.join(", ")}` });
    }
    return steps;
  }
  // Only print copyable commands for known public endpoints. For custom
  // clients, avoid putting catalog-controlled URLs into a shell command.
  if (!matchingPreset(name, server)) {
    steps.push({ state: "info", text: `Configure the registered client in your private ${provider} settings.` });
    return steps;
  }
  if (provider === "claude") {
    steps.push({ state: "info", text: `If not configured, run: claude mcp add --scope local --transport http --client-id "$${clientIdEnv}"` +
      (clientSecretEnv ? " --client-secret" : "") + (callbackPort ? ` --callback-port ${callbackPort}` : "") + ` ${name} ${server.url}` });
    if (clientSecretEnv) steps.push({ state: "info", text: "Enter the client secret at the masked prompt." });
  } else {
    steps.push({ state: "info", text: `If not configured, run: codex mcp add ${name} --url ${server.url} --oauth-client-id "$${clientIdEnv}"` +
      (clientSecretEnv ? ` --oauth-client-secret "$${clientSecretEnv}"` : "") });
    steps.push({ state: "info", text: "Register the exact callback printed by Codex. Keep its user config private." });
  }
  return steps;
};
