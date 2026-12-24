import type { McpServer } from "../catalog/discover.js";
import type { Provider } from "../lockfile/schema.js";

export const mcpFiles: Record<Provider, string> = {
  opencode: "opencode.json", claude: ".mcp.json", codex: ".codex/config.toml",
};

const reference = (value: string): string => value.replace(/\$\{([^}]+)\}/g, "{env:$1}");
const references = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, reference(value)]));

// Codex reads *whole* values from env_http_headers. Only the dedicated
// bearer_token_env_var setting adds the authorization scheme itself.
export const codexHeader = (key: string, value: string) => {
  const bearer = /^Bearer \$\{([A-Za-z_][A-Za-z_0-9]*)\}$/i.exec(value);
  if (key.toLowerCase() === "authorization" && bearer) return { bearer: bearer[1]! };
  const variable = /\$\{([^}]+)\}/.exec(value);
  if (!variable) return { literal: value };
  if (variable[0] === value) return { env: variable[1]! };
  return { env: `${variable[1]}_HEADER`, fullHeader: true };
};

// Claude Code stores registered secrets in its own credential store. Codex
// stores them in user configuration. A project entry would shadow that setup.
export const nativeRegistration = (server: McpServer, provider: Provider): boolean =>
  provider !== "opencode" && server.transport === "http" && !!server.oauth && !!server.oauth.clientIdEnv;

export const providerServer = (server: McpServer, provider: Provider): Record<string, unknown> | undefined => {
  if (nativeRegistration(server, provider)) return undefined;
  if (server.transport === "stdio") {
    if (provider === "opencode") return {
      type: "local", command: [server.command, ...(server.args ?? [])].map(reference),
      ...(server.env ? { environment: references(server.env) } : {}),
    };
    return {
      ...(provider === "claude" ? { type: "stdio" } : {}),
      command: server.command,
      ...(server.args?.length ? { args: server.args } : {}),
      ...(server.env ? { env: server.env } : {}),
    };
  }
  const { url, headers, oauth } = server;
  if (provider === "claude") return {
    type: "http", url, ...(headers ? { headers } : {}),
    ...(oauth && (oauth.callbackPort || oauth.scopes) ? { oauth: {
      ...(oauth.callbackPort ? { callbackPort: oauth.callbackPort } : {}),
      ...(oauth.scopes ? { scopes: oauth.scopes.join(" ") } : {}),
    } } : {}),
  };
  if (provider === "opencode") {
    const output: Record<string, unknown> = {
      type: "remote", url: reference(url), ...(headers ? { headers: references(headers) } : {}),
    };
    if (oauth === false || Object.keys(headers ?? {}).some(key => key.toLowerCase() === "authorization")) {
      output.oauth = false;
    } else if (oauth && Object.keys(oauth).length) {
      output.oauth = {
        ...(oauth.clientIdEnv ? { client_id: `{env:${oauth.clientIdEnv}}` } : {}),
        ...(oauth.clientSecretEnv ? { client_secret: `{env:${oauth.clientSecretEnv}}` } : {}),
        ...(oauth.scopes ? { scope: oauth.scopes.join(" ") } : {}),
        ...(oauth.callbackPort ? {
          callback_port: oauth.callbackPort,
          redirect_uri: `http://127.0.0.1:${oauth.callbackPort}/callback`,
        } : {}),
      };
    }
    return output;
  }
  const output: Record<string, unknown> = { url };
  const literals: Record<string, string> = {};
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    const header = codexHeader(key, value);
    if (header.bearer) output.bearer_token_env_var = header.bearer;
    else if (header.env) env[key] = header.env;
    else literals[key] = value;
  }
  if (Object.keys(literals).length) output.http_headers = literals;
  if (Object.keys(env).length) output.env_http_headers = env;
  if (oauth && oauth.callbackPort) output.oauth = { callback_port: oauth.callbackPort };
  if (oauth && oauth.scopes) output.scopes = oauth.scopes;
  return output;
};

export const providerServers = (servers: Record<string, McpServer>, provider: Provider) =>
  Object.fromEntries(Object.entries(servers).flatMap(([name, server]) => {
    const rendered = providerServer(server, provider);
    return rendered ? [[name, rendered]] : [];
  }));
