import { builtinMcps, matchingPreset } from "../catalog/builtin.js";
import type { McpServer } from "../catalog/discover.js";
import { personalCatalog, personalSelection } from "../catalog/personal.js";
import { DEFAULT_CATALOG_SOURCE } from "../catalog/resolve.js";
import type { CliOptions } from "../cli.js";
import { readLockfile } from "../lockfile/io.js";
import { parseEntryId, PROVIDERS } from "../lockfile/schema.js";
import { introspect } from "../mcp/introspect.js";
import { findOpencodeToken } from "../mcp/opencode-auth.js";
import { readOpencodeStatuses } from "../mcp/opencode-status.js";
import { authLabel, authMethod, canUseOAuth, loginHint, prerequisiteSteps, registrationSteps, safeDetail, type SetupStep } from "../mcp/setup.js";
import { projectConfiguration, userConfiguration } from "../providers/connection.js";
import { disabledMcpServers } from "../providers/local-config.js";
import { mcpFiles } from "../providers/mcp.js";
import { collectEnvVars, interpolateEnvVars, loadEnvLocal } from "../secrets/interpolate.js";
import * as ui from "../ui/prompts.js";
import { choices } from "./choices.js";
import { inspectLocalEntries } from "./locksync.js";

const verifyHttp = async (root: string, name: string, server: McpServer, useOpenCode: boolean) => {
  if (server.transport !== "http") return { status: "stdio" as const };
  const env = loadEnvLocal(root);
  if (collectEnvVars(server).some(key => !(process.env[key] ?? env[key])?.trim())) {
    return { status: "missing-environment" as const };
  }
  const resolved = interpolateEnvVars(server, env);
  const token = useOpenCode && canUseOAuth(name, server)
    ? findOpencodeToken(name, resolved.url, true) : undefined;
  const result = await introspect(resolved, {
    allowStdio: false, authToken: token?.status === "ok" ? token.accessToken : undefined,
  }).catch(() => undefined);
  if (!result) return { status: "failed" as const };
  if (result.ok) return { status: "verified" as const, toolCount: result.tools.length };
  // Neither raw transport errors nor values from the server belong in this
  // report; they can include credentials or untrusted server instructions.
  return { status: result.authRequired ? "authorization-required" as const : "failed" as const };
};

export const connect = async (options: CliOptions): Promise<void> => {
  const { targetRoot: root, personal } = options;
  const name = options.positionals[0]!.replace(/^mcp:/, "");
  const id = `mcp:${name}`;
  if (!parseEntryId(id)) throw new Error("Expected an MCP name or mcp:<name>.");
  const suffix = personal ? " --personal" : "";
  const lock = readLockfile(root);
  const providers = lock?.providers?.length ? lock.providers : [...PROVIDERS];
  const entry = personal ? undefined : lock?.entries[id];
  const installed = personal ? personalSelection(root).find(item => item.name === name)
    : lock && entry ? inspectLocalEntries(root, { ...lock, entries: { [id]: entry } }).catalog.mcp[0] : undefined;
  if (entry && !installed) throw new Error(`Restore the ${id} definition in .agents/config.json before connecting.`);
  const locator = lock?.catalog.source ?? DEFAULT_CATALOG_SOURCE;
  const item = installed ?? (personal ? personalCatalog() : (await choices(locator, true)).catalog.mcp)
    .find(candidate => candidate.name === name);
  if (!item) throw new Error(`Unknown MCP. Run \`quiver-cli available --type=mcp${suffix}\`.`);
  const server = item.server;
  const enabled = !!installed && (personal || !disabledMcpServers(root).has(name));
  const preset = matchingPreset(name, server);
  const auth = authLabel(name, server);
  const method = authMethod(name, server);
  const steps: SetupStep[] = [];
  const registered = server.transport === "http" && !!server.oauth && !!server.oauth.clientIdEnv;
  const configs = providers.map(provider => {
    const user = userConfiguration(root, provider, name, server);
    const project = !installed ? "pending" : !enabled ? "disabled" : projectConfiguration(root, provider, name, server);
    const inherited = user === "configured" && (project === "pending" ||
      project === "client-managed" || (project === "missing" && registered));
    return { provider, file: mcpFiles[provider], status: inherited ? "user-configured" : project, user };
  });
  const optional = configs.every(item => item.status === "user-configured" || item.user === "hosted-github");
  if (!lock) steps.push({ state: optional ? "info" : "todo", text: "Initialize this project: quiver-cli init --empty" });
  if (!installed) steps.push({
    state: optional ? "info" : "todo",
    text: `${optional ? "Optional project setup" : "Install"}: quiver-cli add ${id}${suffix}`,
  });
  else {
    steps.push({ state: "done", text: personal ? "Added locally for this project" : "Installed in this project" });
    if (!enabled) steps.push({ state: "todo", text: `Disabled locally. Run: quiver-cli enable ${id}` });
  }
  if (entry?.type === "mcp") {
    if (entry.configDigest !== item.configDigest) {
      steps.push({ state: "info", text: "Local definition changed. Review it before connecting." });
    } else if (entry.toolsFetchedAt && entry.tools) {
      steps.push({ state: "done", text: `Recorded ${Object.keys(entry.tools).length} tools on ${entry.toolsFetchedAt} (historical snapshot)` });
    }
    if (entry.authRequired) steps.push({ state: "info", text: "A previous direct check required authorization." });
    const replacement = builtinMcps().find(m => m.name === name && m.configDigest !== item.configDigest);
    if (replacement && entry.source.kind === "github" && entry.source.repo === "nbialk/quiver-catalog") {
      steps.push({ state: "info", text: `Preview the built-in ${authLabel(name, replacement.server)} setup: quiver-cli update ${id} --source=builtin --dry-run` });
    }
  }
  for (const { provider, file, status, user } of configs) {
    if (user === "hosted-github") steps.push({ state: "done", text: `${provider}: the hosted GitHub MCP is already configured in user settings. The built-in OAuth option runs locally.` });
    if (user === "different") steps.push({ state: "info", text: `${provider}: a different server uses this name in user settings. Check before overriding it.` });
    if (user === "disabled") steps.push({ state: "info", text: `${provider}: the user-level entry is disabled.` });
    if (user === "registration-missing") steps.push({ state: "info", text: `${provider}: found the endpoint; no complete client registration was detected.` });
    if (status === "user-configured") steps.push({ state: "done", text: `${provider}: matching endpoint${registered ? " and client registration" : ""} found in user settings` });
    else if (status === "configured") steps.push({ state: "done", text: `${provider}: configured in ${file}` });
    else if (status === "client-managed") steps.push({ state: "info", text: `${provider}: registration is managed privately by the client` });
    else if (status !== "disabled" && status !== "pending") {
      steps.push({ state: "todo", text: `${provider}: ${file} is ${status}. Review it, then run quiver-cli sync` });
    }
  }
  const pending = configs.filter(item => item.status !== "user-configured").map(item => item.provider);
  if ((!installed || enabled) && pending.length) {
    const prerequisites = prerequisiteSteps(root, name, server, pending);
    if (optional && !installed) {
      for (const step of prerequisites) {
        if (step.state === "todo") steps.push({ state: "info", text: `For the optional local setup: ${step.text}` });
      }
    } else steps.push(...prerequisites);
  }

  const verification = !options.verify ? { status: "not-checked" as const } :
    !installed ? { status: "not-installed" as const } : !enabled ? { status: "disabled" as const } :
    await verifyHttp(root, name, server, providers.includes("opencode"));
  const verified = verification.status === "verified";
  const canObserve = configs.some(c => c.provider === "opencode" &&
    (enabled || c.status === "user-configured" || (!installed && c.user === "hosted-github")));
  const observation = options.opencodeStatus && canObserve
    ? { sameNameStatus: readOpencodeStatuses(root).get(name) ?? null, endpointVerified: false } : undefined;
  if (observation) steps.push({ state: "info", text: `OpenCode reports ${observation.sameNameStatus ?? "no status"} for this name (endpoint unverified).` });
  if (verified) {
    steps.push({ state: "done", text: `Direct HTTP connection verified · ${verification.toolCount} tools` });
  } else if (verification.status === "not-installed" || verification.status === "disabled") {
    steps.push({ state: "info", text: "Direct verification requires an enabled project installation." });
  } else if (verification.status === "authorization-required") {
    steps.push({ state: "info", text: "Direct HTTP authorization rejected. Your client can have its own session." });
  } else if (verification.status === "failed") {
    steps.push({ state: "todo", text: "Direct HTTP check failed. Check the URL, network and client permissions." });
  } else if (verification.status === "missing-environment") {
    steps.push({ state: "todo", text: "Supply missing variables to Quiver in the shell or .env.local before verifying." });
  } else if (enabled && server.transport === "http") {
    steps.push({ state: "info", text: `Live status unknown. Test direct access: quiver-cli connect ${id}${suffix} --verify` });
  } else if (enabled) {
    steps.push({ state: "info", text: "Direct verification is for HTTP only. Check this local server in your client." });
  }
  if (!observation && canObserve) {
    steps.push({ state: "info", text: `Check OpenCode: quiver-cli connect ${id}${suffix} --opencode-status (may start plugins and servers)` });
  }
  if (!installed || enabled) {
    for (const { provider, status } of configs) {
      if (provider === "claude" && status === "configured") {
        steps.push({ state: "info", text: `Claude Code: check approval with claude mcp get ${name}. Review the project server before approving it.` });
      }
      if (provider === "codex" && status === "configured") {
        steps.push({ state: "info", text: `Codex: confirm the project server with codex mcp get ${name} in a trusted workspace.` });
      }
      if (status !== "user-configured") steps.push(...registrationSteps(provider, name, server));
      if ((method === "oauth" || method === "oauth-client") &&
          !(provider === "opencode" && observation?.sameNameStatus === "connected")) {
        const needsLogin = provider === "opencode" && observation?.sameNameStatus === "needs_auth";
        steps.push({ state: needsLogin ? "todo" : "info", text: `${needsLogin ? "Confirm the URL, then sign in" : "If sign-in is pending"}: ${loginHint(provider, name)}` });
      }
    }
  }
  if (options.opencodeStatus && !canObserve) {
    steps.push({ state: "info", text: "No enabled OpenCode configuration to check for this server." });
  }
  const ok = (!options.verify || verified) && (!options.opencodeStatus || !!observation?.sameNameStatus);
  const report = {
    ok, id, personal: !!personal, installed: !!installed, enabled, transport: server.transport,
    auth, authMethod: method, detail: safeDetail(name, server), docs: preset?.docs, providers: configs, verification,
    ...(observation ? { opencodeStatus: observation } : {}), steps,
  };
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    const c = ui.palette();
    const markers = { done: c.green("✔"), todo: c.yellow("→"), info: c.dim("·") };
    ui.block([
      `${c.bold(id)} · ${auth} · ${server.transport}${personal ? " · personal" : ""}`,
      c.dim(report.detail), "",
      ...steps.map(step => `  ${markers[step.state]} ${step.text}`),
      ...(report.docs ? ["", `Setup guide: ${report.docs}`] : []),
    ]);
  }
  if (!ok) process.exitCode = 1;
};
