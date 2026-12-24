import type { CliOptions } from "../cli.js";
import { jsonDigest } from "../catalog/digest.js";
import { repoCatalogExists } from "../catalog/repo.js";
import {
  lockfilePath,
  readLockfile,
  requireV2Lockfile,
  writeLockfile,
} from "../lockfile/io.js";
import { parseEntryId } from "../lockfile/schema.js";
import { diffSnapshots, isEmptyDiff, type ToolDiff } from "../mcp/diff.js";
import { introspect } from "../mcp/introspect.js";
import { findOpencodeToken } from "../mcp/opencode-auth.js";
import { readOpencodeStatuses } from "../mcp/opencode-status.js";
import { canUseOAuth } from "../mcp/setup.js";
import { toSnapshot } from "../mcp/snapshot.js";
import { assertSafeMutationPath } from "../path.js";
import { checkDependency, type DependencyReport } from "../plugins/check.js";
import { disabledMcpServers } from "../providers/local-config.js";
import { checkProviders } from "../providers/write.js";
import { collectEnvVars, interpolateEnvVars, loadEnvLocal } from "../secrets/interpolate.js";
import * as ui from "../ui/prompts.js";
import { formatCheck, verboseChecks } from "./check-report.js";
import {
  acceptLocalEntries,
  inspectLocalEntries,
  type LocalDriftItem,
  type LocalIssue,
} from "./locksync.js";
import { checkSourceUpdates, type SourceUpdateReport } from "./update-plan.js";

export { hasCommand } from "../plugins/check.js";
export { summarize } from "./check-report.js";

interface PluginRequirementIssue {
  id: string;
  command: string;
}

export interface McpReport {
  id: string;
  status: "ok" | "missing-baseline" | "skipped" | "error" | "drift" | "accepted";
  baseline: "present" | "missing";
  intentional?: boolean;
  reason?: string;
  authRequired?: boolean;
  opencodeStatus?: { sameNameStatus: string | null; endpointVerified: false };
  diff?: ToolDiff;
  tokens?: number;
}

export interface CheckReport {
  ok: boolean;
  complete: boolean;
  status: "ok" | "drift" | "incomplete";
  checked: CheckedCounts;
  skillDrift: LocalDriftItem[];
  configDrift: LocalDriftItem[];
  missing: LocalIssue[];
  unsafe: LocalIssue[];
  accepted: string[];
  acceptanceBlocked: boolean;
  pluginRequirements: PluginRequirementIssue[];
  pluginDependencies: DependencyReport[];
  sourceUpdates: SourceUpdateReport[];
  shims: string[];
  mcp: McpReport[];
}

export const check = async (options: CliOptions): Promise<void> => {
  const progress = await ui.progress(!options.json);
  try {
    await runCheck(options, progress);
  } finally {
    progress.clear();
  }
};

const runCheck = async (options: CliOptions, progress: ui.Progress): Promise<void> => {
  const lock = readLockfile(options.targetRoot);
  if (!lock) {
    return fail(options, "no-lockfile", "No quiver.lock found. Run `quiver-cli init` first.");
  }
  if (!repoCatalogExists(options.targetRoot)) {
    return fail(options, "no-agents", "No .agents/ directory found. Run `quiver-cli init` first.");
  }

  const [target] = options.positionals;
  if (options.positionals.length > 1 || (target && options.all)) {
    return fail(options, "invalid-target", "Select exactly one installed id or --all, not both.");
  }
  if (target && (!parseEntryId(target) || !Object.hasOwn(lock.entries, target))) {
    return fail(options, "not-installed", `Not installed: ${target}. Use an installed id such as skill:name or mcp:name.`);
  }
  if (options.accept) {
    if (!target && !options.all) {
      return fail(options, "accept-target-required", "Use `quiver-cli check <id> --accept` or `quiver-cli check --all --accept`.");
    }
    try {
      requireV2Lockfile(lock);
      assertSafeMutationPath(options.targetRoot, lockfilePath(options.targetRoot), "Lockfile");
    } catch (error) {
      return fail(options, "accept-not-allowed", error instanceof Error ? error.message : String(error));
    }
  }

  const initialLockDigest = options.accept ? jsonDigest(lock) : null;
  const env = loadEnvLocal(options.targetRoot);
  let local;
  try {
    progress.update("Checking local files…");
    local = inspectLocalEntries(options.targetRoot, lock);
  } catch (error) {
    progress.clear();
    return fail(options, "invalid-local-content", error instanceof Error ? error.message : String(error));
  }
  const { catalog } = local;
  const selected = new Set(target ? [target] : Object.keys(lock.entries));
  const missing = local.missing.filter((item) => selected.has(item.id));
  const unsafe = local.unsafe.filter((item) => selected.has(item.id));
  const verbose = options.verbose && !options.json ? verboseChecks(progress, selected) : undefined;
  const acceptanceBlocked = options.accept && (missing.length > 0 || unsafe.length > 0);
  const accepting = options.accept && !acceptanceBlocked;
  const accepted = new Set(accepting ? selected : []);
  const drift = local.drift.filter((item) => selected.has(item.id) && !accepting);
  const skillDrift = drift.filter((item) => item.kind === "content");
  const configDrift = drift.filter((item) => item.kind === "config");

  const skillByName = new Map(catalog.skills.map((s) => [s.name, s]));
  const commandByName = new Map(catalog.commands.map((c) => [c.name, c]));
  const pluginByName = new Map(catalog.plugins.map((p) => [p.name, p]));
  const mcpByName = new Map(catalog.mcp.map((m) => [m.name, m]));
  const pluginRequirements: PluginRequirementIssue[] = [];
  const pluginDependencies: DependencyReport[] = [];
  const checked = { skills: 0, commands: 0, mcp: 0, plugins: 0 };

  for (const id of selected) {
    const entry = lock.entries[id]!;
    const p = parseEntryId(id);
    if (!p) continue;
    if (entry.type === "skill") {
      if (skillByName.has(p.name)) checked.skills += 1;
    } else if (entry.type === "command") {
      if (commandByName.has(p.name)) checked.commands += 1;
    } else if (entry.type === "plugin") {
      const cat = pluginByName.get(p.name);
      if (!cat) continue;
      checked.plugins += 1;
      if (lock.providers?.length && !lock.providers.includes(cat.provider)) {
        continue;
      }
      for (const requirement of cat.requires) {
        progress.update(`Checking dependencies… ${id}`);
        const dependency = await checkDependency(id, requirement, !options.offline, entry.binaries);
        pluginDependencies.push(dependency);
        verbose?.dependency(dependency);
        if (dependency.status === "missing") pluginRequirements.push({ id, command: dependency.command });
      }
    } else if (mcpByName.has(p.name)) {
      checked.mcp += 1;
    }
  }

  // --- Provider shim drift (out-of-sync / missing / stale generated files) --
  progress.update("Checking provider configuration…");
  const shimProblems = checkProviders(options.targetRoot, catalog, lock);

  let statuses: Map<string, string> | undefined;
  const mcpReports: McpReport[] = [];
  const disabled = disabledMcpServers(options.targetRoot);
  const initialLocalDigest = accepting
    ? jsonDigest({ local, disabled: [...disabled].sort() })
    : null;

  for (const id of selected) {
    const entry = lock.entries[id]!;
    if (entry.type !== "mcp") continue;
    const p = parseEntryId(id)!;
    const catMcp = mcpByName.get(p.name);
    if (!catMcp) continue;
    const recordMcp = (item: McpReport) => {
      mcpReports.push(item);
      verbose?.mcp(item, catMcp.server.transport === "stdio");
    };
    const configChanging = accepting && entry.configDigest !== catMcp.configDigest;
    const resetChangedBaseline = () => {
      if (!configChanging) return;
      // Tools and auth observations belong to the configuration they came from.
      entry.tools = null;
      entry.toolsFetchedAt = null;
      delete entry.authRequired;
    };
    const baseline = entry.tools && !configChanging ? "present" : "missing";
    const skipReason = options.offline
      ? "offline"
      : disabled.has(p.name)
        ? "disabled locally"
        : catMcp.server.transport === "stdio" && !options.introspectStdio
          ? "stdio server skipped (pass --introspect-stdio to run it)"
          : null;
    if (skipReason || acceptanceBlocked) {
      resetChangedBaseline();
      recordMcp({
        id,
        status: "skipped",
        baseline,
        intentional: Boolean(skipReason),
        reason: skipReason ?? "acceptance blocked by missing or unsafe local content",
      });
      continue;
    }

    progress.update(`Checking tools… ${id}`);
    const missingEnv = collectEnvVars(catMcp.server).filter(name => !(process.env[name] ?? env[name])?.trim());
    if (missingEnv.length) {
      resetChangedBaseline();
      recordMcp({
        id, status: "skipped", baseline, intentional: false,
        reason: `Missing environment: ${missingEnv.join(", ")}. Setup: quiver-cli connect ${id}`,
      });
      continue;
    }
    const server = interpolateEnvVars(catMcp.server, env);
    // OAuth-protected HTTP servers: reuse opencode's access token (read-only).
    const usesOAuth = canUseOAuth(p.name, server);
    const cred = usesOAuth
      ? server.oauth ? findOpencodeToken(p.name, server.url, true) : findOpencodeToken(p.name, server.url)
      : ({ status: "none" } as const);
    let res;
    try {
      res = await introspect(server, {
        allowStdio: options.introspectStdio,
        authToken: cred.status === "ok" ? cred.accessToken : undefined,
      });
    } catch (error) {
      res = { ok: false as const, reason: error instanceof Error ? error.message : String(error) };
    }
    if (!res.ok) {
      if (options.opencodeStatus && server.transport === "http" && res.authRequired) {
        statuses ??= readOpencodeStatuses(options.targetRoot);
        const status = statuses.get(p.name);
        const reason = status
          ? `The same-named OpenCode entry in this project reports '${status}'. ` +
            "The status API does not return its URL or tool schemas; the endpoint is unverified and the snapshot is incomplete."
          : "Direct HTTP authorization rejected. No status was available for a same-named OpenCode entry in this project. Snapshot incomplete.";
        if (accepting) {
          // Do not pair an old tool baseline with a newly accepted config.
          accepted.delete(id);
          if (entry.configDigest !== catMcp.configDigest) configDrift.push({ id, kind: "config" });
        }
        recordMcp({
          id, status: "skipped", intentional: false, reason,
          opencodeStatus: { sameNameStatus: status ?? null, endpointVerified: false },
          baseline: entry.tools ? "present" : "missing",
        });
        continue;
      }
      resetChangedBaseline();
      if (accepting && res.authRequired) entry.authRequired = true;
      const advice = usesOAuth ? authHint(cred.status, p.name)
        : "Direct HTTP authorization rejected. Check the configured credential and header format.";
      const reason = res.authRequired ? `${advice} Setup: quiver-cli connect ${id}` : res.reason;
      recordMcp({
        id,
        status: res.authRequired ? "skipped" : "error",
        baseline,
        intentional: false,
        reason,
        ...(res.authRequired ? { authRequired: true } : {}),
      });
      continue;
    }

    resetChangedBaseline();
    const current = toSnapshot(res.tools);
    const tokens = Object.values(current).reduce((sum, tool) => sum + (tool.tokens ?? 0), 0);
    const diff = entry.tools ? diffSnapshots(entry.tools, current) : undefined;
    if (accepting) {
      entry.tools = current;
      entry.toolsFetchedAt = new Date().toISOString();
      delete entry.authRequired;
      recordMcp({ id, status: "accepted", baseline: "present", tokens, ...(diff ? { diff } : {}) });
    } else if (!diff) {
      recordMcp({ id, status: "missing-baseline", baseline, tokens });
    } else if (isEmptyDiff(diff)) {
      recordMcp({ id, status: "ok", baseline, tokens });
    } else {
      recordMcp({ id, status: "drift", baseline, tokens, diff });
    }
  }

  const sourceUpdates = await checkSourceUpdates(options, lock, [...selected].sort(), options.json || options.offline ? undefined : {
    start: (id, completed, total) => progress.update(`Checking sources… ${completed + 1}/${total} · ${id}`),
    complete: (result) => verbose?.source(result),
  });
  progress.clear();

  if (accepting && accepted.size) {
    try {
      assertSafeMutationPath(options.targetRoot, lockfilePath(options.targetRoot), "Lockfile");
      const currentLock = readLockfile(options.targetRoot);
      if (!currentLock || jsonDigest(currentLock) !== initialLockDigest ||
          jsonDigest({
            local: inspectLocalEntries(options.targetRoot, currentLock),
            disabled: [...disabledMcpServers(options.targetRoot)].sort(),
          }) !== initialLocalDigest) {
        throw new Error("Check inputs changed");
      }
    } catch {
      return fail(
        options,
        "concurrent-change",
        "quiver.lock or local .agents content changed while checking. No baselines were accepted. " +
          `Retry \`quiver-cli check ${target ?? "--all"} --accept\` after other edits finish.`,
      );
    }
    acceptLocalEntries(catalog, lock, accepted);
    writeLockfile(options.targetRoot, lock);
  }

  const hasDrift =
    skillDrift.length > 0 ||
    configDrift.length > 0 ||
    pluginRequirements.length > 0 ||
    pluginDependencies.some((item) => item.status === "incompatible") ||
    shimProblems.length > 0 ||
    mcpReports.some((r) => r.status === "drift");
  const complete =
    missing.length === 0 && unsafe.length === 0 &&
    pluginDependencies.every((item) => item.status !== "unknown" && item.freshness !== "unknown") &&
    sourceUpdates.every((item) => item.status !== "error" && item.status !== "legacy") &&
    mcpReports.every((r) => r.status === "ok" || r.status === "drift" || r.status === "accepted");
  const hasProblems =
    hasDrift || missing.length > 0 || unsafe.length > 0 ||
    pluginDependencies.some((item) => item.status === "unknown") ||
    sourceUpdates.some((item) => item.status === "error") ||
    mcpReports.some((r) =>
      r.status === "error" || r.status === "missing-baseline" ||
      (r.status === "skipped" && !r.intentional));
  const result: CheckReport = {
    ok: !hasProblems,
    complete,
    status: hasDrift ? "drift" : hasProblems || !complete ? "incomplete" : "ok",
    checked,
    skillDrift,
    configDrift,
    missing,
    unsafe,
    accepted: [...accepted],
    acceptanceBlocked,
    pluginRequirements,
    pluginDependencies,
    sourceUpdates,
    shims: shimProblems,
    mcp: mcpReports,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    ui.block(formatCheck(result, options));
  }
  if (hasProblems) process.exitCode = 1;
};

export interface CheckedCounts {
  skills: number;
  commands: number;
  mcp: number;
  plugins: number;
}

// Actionable skip reason for OAuth-protected servers, based on what we found
// in opencode's credential store.
export const authHint = (
  cred: "ok" | "expired" | "none",
  name: string,
): string => {
  const detail = cred === "expired" ? "V1 OAuth token expired" : cred === "ok" ? "V1 OAuth token rejected" : "Direct HTTP authorization rejected";
  return `${detail}. On V2 use --opencode-status to check the same-named project entry; on V1 use 'opencode mcp auth ${name}'.`;
};

const fail = async (
  options: CliOptions,
  code: string,
  message: string,
): Promise<void> => {
  if (options.json) console.log(JSON.stringify({ ok: false, complete: false, status: "error", error: code, message, accepted: [] }));
  else await ui.error(message);
  process.exitCode = 1;
};
