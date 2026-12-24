import type { CliOptions } from "../cli.js";
import { resolveInstalledId } from "../cli.js";
import { repoCatalogExists } from "../catalog/repo.js";
import { readLockfile, requireV2Lockfile } from "../lockfile/io.js";
import { writeProviders } from "../providers/write.js";
import { installBinaries } from "../plugins/binaries.js";
import { checkDependency, type DependencyReport } from "../plugins/check.js";
import { isManaged } from "../plugins/requirements.js";
import * as ui from "../ui/prompts.js";
import { count, dependencyRow, formatReport, shortReason, type ReportRow } from "../ui/report.js";
import { installPreparedEntry } from "./install.js";
import { inspectLocalEntries } from "./locksync.js";
import { planUpdates, type UpdateReport, type UpdateStatus } from "./update-plan.js";

const printReports = (
  reports: UpdateReport[], dependencies: DependencyReport[],
  { dryRun, verbose }: CliOptions, providerError?: string,
): void => {
  const labels: Record<UpdateStatus, Pick<ReportRow, "level" | "message">> = {
    updated: dryRun ? { level: "update", message: "Update available" } : { level: "success", message: "Updated" },
    "up-to-date": { level: "success", message: "Up to date" },
    pinned: { level: "skipped", message: "Pinned" },
    skipped: { level: "skipped", message: "Skipped (provider disabled)" },
    "local-changes": { level: "warning", message: "Local changes preserved" },
    legacy: { level: "warning", message: "Unverified legacy source" },
    error: { level: "error", message: "Update failed" },
  };
  const rows: ReportRow[] = [];
  const notes = new Set<string>();
  const changes = new Set<string>();
  for (const item of reports) {
    for (const binary of item.binaries ?? []) {
      if (binary.action === "current" || item.status === "error") continue;
      changes.add(`${item.id}:${binary.command}`);
      const versions = binary.from && binary.from !== binary.to ? `${binary.from} → ${binary.to}` : binary.to;
      const action = dryRun ? `Would ${binary.action}` : "Installed";
      rows.push({
        id: item.id, level: dryRun ? "update" : "success",
        message: `${action} ${binary.command} ${versions}`,
      });
    }
    if (!verbose && (item.status === "up-to-date" || item.status === "pinned")) continue;
    // Failures before a candidate was prepared are read-only. Failed writes
    // can include recovery paths that must stay visible even in compact mode.
    if (!verbose && item.status === "error" && !item.to) {
      rows.push({ id: item.id, level: "error", message: shortReason(item.reason, "Source check failed") });
      continue;
    }
    const { level, message } = labels[item.status];
    rows.push({
      id: item.id, level, message: item.scope === "adapter" ? `Adapter: ${message}` : message,
      detail: item.status === "error" ? item.reason : undefined,
    });
    if (!dryRun && item.id.startsWith("mcp:") && item.status === "updated" && item.contentChanged) {
      notes.add(`Review setup and sign-in: quiver-cli connect ${item.id}`);
    }
    if (item.reason && item.status !== "error" && verbose) notes.add(item.reason);
  }
  if (providerError) rows.push({ id: "providers", level: "error", message: "Sync failed", detail: providerError });
  for (const dependency of dependencies) {
    if (!verbose && changes.has(`${dependency.id}:${dependency.command}`)) continue;
    const row = dependencyRow(dependency, verbose);
    if (verbose || row.level !== "success") rows.push(row);
  }
  if (verbose && dependencies.some((item) => !item.managed && item.freshness === "outdated")) {
    notes.add("Update external binaries with their own installer or package manager.");
  }

  const total = (status: UpdateStatus) => reports.filter((item) => item.status === status).length;
  const updated = total("updated");
  const current = total("up-to-date");
  const pinned = total("pinned");
  const failed = total("error");
  const blocked = total("legacy") + total("local-changes");
  const summary = [dryRun ? "Dry run" : "Done"];
  if (!reports.length) summary.push("No installed entries to update");
  if (updated) summary.push(dryRun ? `${count(updated, "update")} available` : `${updated} updated`);
  if (changes.size) summary.push(`${count(changes.size, "binary", "binaries")} ${dryRun ? "to install" : "installed"}`);
  if (current) summary.push(`${count(current, "source")} up to date`);
  if (pinned) summary.push(`${pinned} pinned`);
  if (total("skipped")) summary.push(`${total("skipped")} skipped`);
  if (blocked) summary.push(`${blocked} blocked`);
  if (failed) summary.push(`${failed} failed`);
  if (providerError) summary.push("Provider sync failed");
  ui.block(formatReport(rows, summary.join(" · "), [...notes]));
};

export const update = async (options: CliOptions): Promise<void> => {
  const lock = readLockfile(options.targetRoot);
  if (!lock) throw new Error("No quiver.lock found. Run `quiver-cli init` first.");
  requireV2Lockfile(lock);
  if (!repoCatalogExists(options.targetRoot)) throw new Error("No .agents/ directory found.");
  if (options.positionals.length > 1 || (options.source && !options.positionals.length)) {
    throw new Error("Usage: quiver-cli update [id] [--source=github:owner/repo/path].");
  }
  const ids = options.positionals[0]
    ? [resolveInstalledId(options.positionals[0], lock)] : Object.keys(lock.entries).sort();
  const progress = await ui.progress(!options.json);
  progress.update(options.dryRun ? "Checking for updates…" : "Planning updates…");
  const { reports, pending } = await planUpdates(options, lock, ids, true).finally(progress.clear);

  let contentApplied = false;
  if (!options.dryRun) {
    for (const item of pending) {
      try {
        const { entry, id } = item.prepared;
        if (entry.type === "plugin") await installBinaries(id, entry);
        installPreparedEntry(options.targetRoot, lock, item.prepared, item.digest);
        if (item.report.contentChanged || item.report.binaries?.length) contentApplied = true;
      } catch (error) {
        item.report.status = "error";
        item.report.reason = error instanceof Error ? error.message : String(error);
      }
    }
  }
  let providerError: string | undefined;
  if (contentApplied) {
    try {
      writeProviders(options.targetRoot, inspectLocalEntries(options.targetRoot, lock).catalog, lock);
    } catch (error) {
      providerError = `${error instanceof Error ? error.message : String(error)}. Installed entries are locked; retry quiver-cli sync.`;
    }
  }
  const by = (status: UpdateStatus): string[] => reports.filter((item) => item.status === status).map((item) => item.id);
  const pluginDependencies = (await Promise.all(ids.map(async (id) => {
    const entry = lock.entries[id];
    if (entry?.type !== "plugin" || (lock.providers && !lock.providers.includes(entry.provider))) return [];
    const report = reports.find((item) => item.id === id);
    return Promise.all(entry.requires.map((requirement) => {
      if (!isManaged(requirement)) return checkDependency(id, requirement, !options.offline);
      // Reuse the planned lookup without executing a freshly downloaded binary.
      const latest = report?.binaries?.find((item) => item.command === requirement.command)?.to;
      return checkDependency(id, requirement, false, entry.binaries, { latest });
    }));
  }))).flat();
  const errors = by("error");
  const blocked = [...by("local-changes"), ...by("legacy")];
  const ok = !errors.length && !blocked.length && !providerError;
  if (options.json) {
    console.log(JSON.stringify({
      ok, dryRun: options.dryRun, updated: by("updated"), upToDate: by("up-to-date"),
      pinned: by("pinned"), localChanges: by("local-changes"), legacy: by("legacy"),
      ...(by("skipped").length ? { skipped: by("skipped") } : {}),
      errors, reports, pluginDependencies, ...(providerError ? { providerError } : {}),
    }, null, 2));
  } else {
    printReports(reports, pluginDependencies, options, providerError);
  }
  if (!ok) process.exitCode = errors.length || providerError ? 2 : 1;
};
