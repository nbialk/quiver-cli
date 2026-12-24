import type { CliOptions } from "../cli.js";
import { repoCatalogExists } from "../catalog/repo.js";
import { readLockfile } from "../lockfile/io.js";
import { installBinaries } from "../plugins/binaries.js";
import { formatWriteResult, writeProviders } from "../providers/write.js";
import * as ui from "../ui/prompts.js";
import { formatReport, marker, type ReportRow } from "../ui/report.js";
import { ignoredSourcePaths } from "./gitignore.js";
import { inspectLocalEntries } from "./locksync.js";

export const sync = async (options: CliOptions): Promise<void> => {
  if (options.providers) {
    await ui.error(
      "sync does not change providers. Use `quiver-cli providers <a,b>` instead, then run `quiver-cli sync`.",
    );
    process.exitCode = 1;
    return;
  }
  const lock = readLockfile(options.targetRoot);
  if (!lock) {
    await ui.error("No quiver.lock found. Run `quiver-cli init` first.");
    process.exitCode = 1;
    return;
  }
  if (!repoCatalogExists(options.targetRoot)) {
    await ui.error("No .agents/ directory found. Run `quiver-cli init` first.");
    process.exitCode = 1;
    return;
  }

  const { catalog, drift, missing, unsafe } = inspectLocalEntries(options.targetRoot, lock);
  const rows: ReportRow[] = missing.map(({ id, reason }) => ({
    id, level: "warning", message: "Missing local entry", detail: options.verbose ? reason : undefined,
  }));
  const c = ui.palette();
  if (unsafe.length) {
    for (const { id, reason } of unsafe) {
      rows.push({ id, level: "error", message: "Unsafe local entry", detail: reason });
    }
    ui.block(formatReport(rows, c.red("Sync blocked")));
    process.exitCode = 1;
    return;
  }
  for (const { id, kind } of drift) {
    rows.push({ id, level: "warning", message: kind === "config" ? "MCP definition changed" : "Local content changed" });
  }
  for (const id of ignoredSourcePaths(options.targetRoot)) {
    rows.push({ id, level: "warning", message: "Ignored by Git · remove from .gitignore" });
  }

  let binaries = 0;
  if (options.install) {
    for (const [id, entry] of Object.entries(lock.entries)) {
      if (entry.type !== "plugin" || (lock.providers?.length && !lock.providers.includes(entry.provider))) continue;
      const restored = await installBinaries(id, entry);
      binaries += restored.length;
      if (restored.length) rows.push({ id, level: "success", message: `Restored ${restored.join(", ")} from quiver.lock` });
    }
  }

  const result = writeProviders(options.targetRoot, catalog, lock);
  const summary = [`${marker("success", c)} Synced`];
  if (binaries) summary.push(`${binaries} restored`);
  for (const key of ["generated", "linked", "removed"] as const) {
    if (result[key].length) summary.push(`${result[key].length} ${key}`);
  }
  if (summary.length === 1) summary.push("No changes");
  if (drift.length) summary.push("Baselines unchanged");
  const notes = options.verbose ? formatWriteResult(options.targetRoot, result) : [];
  if (options.verbose && missing.length) notes.push("Remove missing entries with quiver-cli remove <id>");
  if (options.verbose && drift.length) notes.push("After review, accept local changes with quiver-cli check <id> --accept");
  ui.block(formatReport(rows, summary.join(" · "), notes));
};
