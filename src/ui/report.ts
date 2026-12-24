import { stripVTControlCharacters } from "node:util";

import type { DependencyReport } from "../plugins/check.js";
import { palette, type Palette } from "./prompts.js";

export interface ReportRow {
  level: "error" | "warning" | "update" | "success" | "skipped";
  id: string;
  message: string;
  detail?: string;
}

export const marker = (level: ReportRow["level"], color: Palette): string => {
  switch (level) {
    case "error": return color.red("✖");
    case "warning": return color.yellow("⚠");
    case "update": return color.cyan("↑");
    case "success": return color.green("✔");
    case "skipped": return color.dim("–");
  }
};

export const count = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n} ${n === 1 ? singular : plural}`;

const plain = (text: string): string => stripVTControlCharacters(text).replace(/[\x00-\x1f\x7f]/g, " ");

// GitHub download errors prefix the actionable reason with the repo and full
// commit. Keep the original text for verbose reports and JSON.
export const shortReason = (reason: string | undefined, fallback: string): string => {
  const first = reason?.split(/\r?\n/, 1)[0]?.trim()
    .replace(/^Cannot (?:download|resolve) \S+: /, "")
    .replace(/\b[a-f0-9]{40}\b/gi, "…");
  return first && first.length <= 56 ? first : `${fallback} (see --verbose)`;
};

// Pad only visible IDs, before applying color. One long ID shouldn't push the
// entire report off the right edge of a narrow terminal.
export const formatRows = (rows: ReportRow[], width?: number): string[] => {
  const c = palette();
  const column = Math.min(
    width ?? rows.reduce((max, row) => Math.max(max, row.id.length), 0),
    24, Math.floor((process.stdout.columns || 80) * 0.4),
  );
  const lines: string[] = [];
  for (const { id, level, message, detail } of rows) {
    lines.push(`${marker(level, c)} ${plain(id).padEnd(column)}  ${plain(message)}`);
    if (detail) {
      for (const line of detail.split(/\r?\n/)) lines.push(`    ${c.dim(plain(line))}`);
    }
  }
  return lines;
};

export const formatReport = (rows: ReportRow[], summary: string, notes: string[] = []): string[] => {
  const lines = [...formatRows(rows), ...notes];
  if (lines.length) lines.push("");
  lines.push(summary);
  return lines;
};

export const dependencyRow = (item: DependencyReport, verbose: boolean): ReportRow => {
  const { id, command, status, installedVersion, minVersion, latestVersion } = item;
  const binary = id === `plugin:${command}` ? "Binary" : `Binary ${command}`;
  if (verbose) {
    const compatibility = item.compatibility === status ? "" : ` (${item.compatibility})`;
    const versions = [
      installedVersion && `Installed ${installedVersion}`,
      item.managed && (item.lockedVersion ? `Quiver pin ${item.lockedVersion}` : "no Quiver pin"),
      minVersion && `requires >=${minVersion}${compatibility}`,
      latestVersion && `latest ${latestVersion}`,
      item.freshness === "not-checked" && installedVersion && !item.reason && "freshness not checked",
    ].filter(Boolean).join(" · ");
    const level = status === "present" || status === "compatible" ? "success"
      : status === "outdated" ? "update" : "error";
    return {
      id, level, message: `${binary}: ${status}`,
      detail: [versions, item.reason].filter(Boolean).join("\n"),
    };
  }
  switch (status) {
    case "missing":
      if (item.managed) {
        const fix = item.lockedVersion ? "quiver-cli sync --install" : `quiver-cli update ${id}`;
        return { id, level: "error", message: `${binary} missing · ${fix}` };
      }
      return { id, level: "error", message: `${binary} missing from PATH` };
    case "incompatible": {
      if (item.lockedVersion && item.lockedVersion !== installedVersion) {
        return { id, level: "error", message: `${binary} ${installedVersion} · locked ${item.lockedVersion}` };
      }
      const latest = item.freshness === "outdated" ? ` · latest ${latestVersion}` : "";
      return { id, level: "error", message: `${binary} ${installedVersion} · requires >=${minVersion}${latest}` };
    }
    case "unknown":
      return { id, level: "error", message: `${binary}: ${installedVersion ? "latest" : "installed"} version unknown` };
    case "outdated":
      return { id, level: "update", message: `${binary} update available  ${installedVersion} → ${latestVersion}` };
    default: {
      const min = minVersion ? ` (>=${minVersion})` : "";
      const version = installedVersion ? ` ${installedVersion}` : "";
      return { id, level: "success", message: `${command}${version}${min}${item.managed ? " (managed)" : ""}` };
    }
  }
};
