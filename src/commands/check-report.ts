import type { CliOptions } from "../cli.js";
import type { ToolDiff } from "../mcp/diff.js";
import type { DependencyReport } from "../plugins/check.js";
import * as ui from "../ui/prompts.js";
import { count, dependencyRow, formatReport, formatRows, marker, shortReason, type ReportRow } from "../ui/report.js";
import type { CheckedCounts, CheckReport, McpReport } from "./check.js";
import type { SourceUpdateReport } from "./update-plan.js";

export const summarize = (c: CheckedCounts): string => {
  const parts: string[] = [];
  if (c.skills) parts.push(count(c.skills, "skill"));
  if (c.commands) parts.push(count(c.commands, "command"));
  if (c.mcp) parts.push(count(c.mcp, "MCP server"));
  if (c.plugins) parts.push(count(c.plugins, "plugin"));
  return parts.join(", ") || "nothing";
};

const sourceRow = (item: SourceUpdateReport, verbose: boolean): ReportRow => {
  const { id, status, reason } = item;
  const source = item.scope === "adapter" ? "Adapter" : "Source";
  switch (status) {
    case "error":
      return verbose
        ? { id, level: "error", message: `${source} check failed`, detail: reason }
        : { id, level: "error", message: shortReason(reason, `${source} check failed`) };
    case "legacy":
      return { id, level: "warning", message: "Unverified legacy source", detail: verbose ? reason : undefined };
    case "update-available":
      return {
        id, level: "update",
        message: item.blocked ? `${source} update blocked by local changes` : `${source} update available`,
        detail: verbose ? reason : undefined,
      };
    case "pinned":
      return { id, level: "skipped", message: `${source} pinned to a fixed commit` };
    case "skipped":
      return { id, level: "skipped", message: `${source} skipped (offline)` };
    case "up-to-date":
      return { id, level: "success", message: `${source} up to date${item.localChanges ? " · local changes preserved" : ""}` };
  }
};

const toolChanges = (diff: ToolDiff): string => {
  const lines: string[] = [];
  if (diff.added.length) lines.push(`New tools: ${diff.added.join(", ")}`);
  if (diff.removed.length) lines.push(`Removed tools: ${diff.removed.join(", ")}`);
  if (diff.schemaChanged.length) lines.push(`Schema changed: ${diff.schemaChanged.join(", ")}`);
  for (const { name, before, after } of diff.descriptionChanged) {
    lines.push(`${name} description changed:`, `  before: ${before}`, `  after:  ${after}`);
  }
  return lines.join("\n");
};

const mcpRow = (item: McpReport, verbose: boolean, stdio = false): ReportRow => {
  const { id, status, reason, diff, opencodeStatus } = item;
  const accept = `After review: quiver-cli check ${id} --accept${stdio ? " --introspect-stdio" : ""}`;
  switch (status) {
    case "ok":
      return { id, level: "success", message: "Tool snapshot matches" };
    case "accepted":
      // Verbose output is live. Acceptance is confirmed only after the lockfile write.
      return { id, level: "success", message: "Tool snapshot checked (acceptance pending)" };
    case "missing-baseline":
      return {
        id, level: "error", message: "Missing tool baseline",
        detail: verbose ? accept : undefined,
      };
    case "drift":
      return {
        id, level: "error",
        message: diff?.descriptionChanged.length ? "Tool description changed (possible poisoning)" : "Tool drift detected",
        detail: verbose && diff ? `${toolChanges(diff)}\n${accept}` : undefined,
      };
    case "error":
      return verbose
        ? { id, level: "error", message: "Tool check failed", detail: reason }
        : { id, level: "error", message: shortReason(reason, "Tool check failed") };
    case "skipped": {
      if (item.intentional) {
        return { id, level: "skipped", message: `Tools skipped: ${reason}${item.baseline === "missing" ? " · no baseline" : ""}` };
      }
      if (opencodeStatus) {
        const observed = opencodeStatus.sameNameStatus;
        const observation = observed ? `OpenCode: ${observed} (endpoint unverified)` : "No OpenCode status";
        return verbose
          ? { id, level: "error", message: "HTTP authorization rejected", detail: reason }
          : { id, level: "error", message: `HTTP auth rejected · ${observation}` };
      }
      if (item.authRequired && reason) {
        const [message = "", ...hints] = reason.split(". ");
        return {
          id, level: "error", message: message.replace(/^Direct /, ""),
          detail: verbose ? hints.join(". ") : `Setup: quiver-cli connect ${id}`,
        };
      }
      return { id, level: "error", message: reason ?? "Tool check skipped" };
    }
  }
};

// Keep the live per-item trace opt-in. Compact output uses the finished report
// so it can group problems ahead of updates and size columns to visible IDs.
export const verboseChecks = (progress: ui.Progress, selected: Set<string>) => {
  const width = Math.max(0, ...[...selected].map((id) => id.length));
  const show = (row: ReportRow) => {
    progress.clear();
    ui.block(formatRows([row], width));
  };
  return {
    dependency: (item: DependencyReport) => show(dependencyRow(item, true)),
    mcp: (item: McpReport, stdio: boolean) => show(mcpRow(item, true, stdio)),
    source: (item: SourceUpdateReport) => show(sourceRow(item, true)),
  };
};

const localRows = (result: CheckReport, verbose: boolean): ReportRow[] => {
  const rows: ReportRow[] = [];
  for (const [entries, message] of [
    [result.missing, "Missing local entry"], [result.unsafe, "Unsafe local entry"],
  ] as const) {
    for (const { id, reason } of entries) {
      rows.push({ id, level: "error", message, detail: verbose ? reason : undefined });
    }
  }
  for (const { id, kind } of [...result.skillDrift, ...result.configDrift]) {
    rows.push({ id, level: "error", message: kind === "config" ? "MCP definition changed" : "Local content changed" });
  }
  if (result.shims.length) {
    rows.push({
      id: "providers", level: "error",
      message: `${count(result.shims.length, "file")} out of sync · quiver-cli sync`,
      detail: verbose ? result.shims.join("\n") : undefined,
    });
  }
  return rows;
};

const compactRows = (result: CheckReport): ReportRow[] => {
  const rows = localRows(result, false);
  // A failed local read also prevents the source comparison for that entry.
  const unreadable = new Set([...result.missing, ...result.unsafe].map((item) => item.id));
  for (const item of result.sourceUpdates) {
    if (item.status === "error" && unreadable.has(item.id)) continue;
    if (item.status === "error" || item.status === "legacy" || item.status === "update-available") {
      rows.push(sourceRow(item, false));
    }
  }
  for (const item of result.mcp) {
    if (item.status === "ok" || item.status === "accepted") continue;
    if (item.status === "skipped" && (item.intentional || result.acceptanceBlocked)) continue;
    rows.push(mcpRow(item, false));
  }
  for (const dep of result.pluginDependencies) {
    const row = dependencyRow(dep, false);
    if (row.level !== "success") rows.push(row);
  }
  const order = { error: 0, warning: 1, update: 2, skipped: 3, success: 4 };
  return rows.sort((a, b) => order[a.level] - order[b.level] || a.id.localeCompare(b.id));
};

const hints = (result: CheckReport): string[] => {
  const notes: string[] = [];
  // Live snapshots already have their own review hint. A failed or unverified
  // observation should never prompt the user to accept a new MCP definition.
  const unresolved = new Set(result.mcp.filter((item) => item.status !== "ok").map((item) => item.id));
  for (const { id } of [...result.skillDrift, ...result.configDrift]) {
    if (!unresolved.has(id)) notes.push(`After review: quiver-cli check ${id} --accept`);
  }
  if (result.sourceUpdates.some((item) => item.status === "update-available" && !item.blocked)) {
    notes.push("Preview: quiver-cli update --dry-run · Apply: quiver-cli update");
  }
  if (result.pluginDependencies.some((dep) => !dep.managed && dep.freshness === "outdated")) {
    notes.push("Update external binaries with their own installer or package manager.");
  }
  if (result.accepted.length) {
    notes.push(`Accepted local baselines: ${result.accepted.join(", ")}. Source baselines were not changed.`);
  }
  return notes;
};

export const formatCheck = (result: CheckReport, options: Pick<CliOptions, "verbose" | "offline">): string[] => {
  const { verbose, offline } = options;
  const c = ui.palette();
  const rows = verbose ? localRows(result, true) : compactRows(result);
  const notes = verbose ? hints(result) : [];
  const managedUpdates = result.pluginDependencies.filter((dep) => dep.managed && dep.freshness === "outdated");
  for (const id of new Set(managedUpdates.map((dep) => dep.id))) {
    notes.push(`Run: quiver-cli update ${id}`);
  }
  const summary: string[] = [];
  const total = Object.values(result.checked).reduce((sum, n) => sum + n, 0);
  if (result.ok && result.complete) {
    const checked = verbose && total ? summarize(result.checked) : count(total, "entry", "entries");
    summary.push(`${marker("success", c)} Check passed`, checked, "No drift detected");
  } else {
    if (!result.complete) summary.push((result.ok ? c.yellow : c.red)("Check incomplete"));
    if (result.status === "drift") summary.push(c.red("Drift detected"));
    const issues = rows.filter((row) => row.level === "error" || row.level === "warning").length;
    if (verbose && total) summary.push(summarize(result.checked));
    else if (issues) summary.push(count(issues, "issue"));
  }
  const updates = result.sourceUpdates.filter((item) => item.status === "update-available").length +
    result.pluginDependencies.filter((item) => item.freshness === "outdated").length;
  const pinned = result.sourceUpdates.filter((item) => item.status === "pinned").length;
  const skipped = result.mcp.filter((item) => item.intentional).length;
  if (updates) summary.push(count(updates, "update"));
  if (pinned) summary.push(`${pinned} pinned`);
  if (skipped) summary.push(`${count(skipped, "MCP server")} skipped`);
  if (offline) summary.push("Offline");
  if (result.acceptanceBlocked) summary.push("Acceptance blocked · No baselines changed");
  if (!verbose && result.accepted.length) summary.push(`${count(result.accepted.length, "local baseline")} accepted`);
  // In verbose mode the individual checks may already be on screen.
  const streamed = verbose && (result.pluginDependencies.length || result.mcp.length || (!offline && result.sourceUpdates.length));
  if (streamed && !rows.length && !notes.length) return ["", summary.join(" · ")];
  return formatReport(rows, summary.join(" · "), notes);
};
