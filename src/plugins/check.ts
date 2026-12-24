import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { promisify } from "node:util";
import { lt, valid } from "semver";

import { cachedBinary } from "./binaries.js";
import { latestRelease } from "./releases.js";
import { isManaged, type BinaryPins, type PluginRequirement } from "./requirements.js";

const execute = promisify(execFile);

export interface DependencyReport {
  id: string;
  command: string;
  status: "present" | "missing" | "compatible" | "incompatible" | "outdated" | "unknown";
  installedVersion?: string;
  managed?: boolean;
  lockedVersion?: string;
  minVersion?: string;
  latestVersion?: string;
  compatibility: "not-configured" | "compatible" | "incompatible" | "unknown";
  freshness: "not-checked" | "current" | "outdated" | "unknown";
  reason?: string;
}

const findCommand = (command: string): string | null => {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(command)) return null;
  const extensions = process.platform === "win32"
    ? ["", ...(process.env["PATHEXT"] ?? ".EXE;.CMD;.BAT;.COM").split(";")] : [""];
  for (const dir of (process.env["PATH"] ?? "").split(delimiter)) {
    for (const extension of extensions) {
      const path = resolve(dir, command + extension);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile()) return path;
      } catch {
        // Try the next PATH entry.
      }
    }
  }
  return null;
};

export const hasCommand = (command: string): boolean => findCommand(command) !== null;

// Keep prerelease/build identifiers and reject partial versions instead of
// coercing arbitrary numbers (dates, commit IDs) into a healthy version.
export const extractVersion = (output: string): string | null => {
  const match = output.match(/(?:^|[\s(])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?=$|[\s)])/);
  return match ? valid(match[1]) : null;
};

export const checkDependency = async (
  id: string, requirement: PluginRequirement, online: boolean,
  binaries?: BinaryPins, plan?: { latest?: string },
): Promise<DependencyReport> => {
  const command = typeof requirement === "string" ? requirement : requirement.command;
  const minVersion = typeof requirement === "string" ? undefined : requirement.minVersion;
  const report: DependencyReport = {
    id, command, status: "present", compatibility: minVersion ? "unknown" : "not-configured",
    freshness: "not-checked", ...(minVersion ? { minVersion } : {}),
  };
  const managed = isManaged(requirement);
  const pin = managed ? binaries?.[command] : undefined;
  if (managed) {
    report.managed = true;
    report.lockedVersion = pin?.version;
  }
  try {
    const executable = managed ? pin && cachedBinary(command, pin) : findCommand(command);
    if (!executable) {
      if (!managed) return { ...report, status: "missing", reason: "Executable not found in PATH" };
      report.status = "missing";
      report.reason = pin ? "Run quiver-cli sync --install to restore the locked binary" : `Run quiver-cli update ${id} to lock this binary`;
    } else if (typeof requirement === "string") {
      return { ...report, reason: "Presence only; version metadata not configured" };
    } else {
      if (plan && pin) {
        // During update only inspect the verified cache. check/list probe the executable.
        report.installedVersion = pin.version;
      } else {
        const { stdout, stderr } = await execute(executable, requirement.versionArgs ?? ["--version"], {
          encoding: "utf8", timeout: 5000, killSignal: "SIGKILL", maxBuffer: 64 * 1024, windowsHide: true,
        });
        const installed = extractVersion(`${stdout}\n${stderr}`);
        if (!installed) throw new Error("Version command returned no recognizable semantic version");
        report.installedVersion = installed;
      }
      if (pin && report.installedVersion !== pin.version) {
        report.compatibility = report.status = "incompatible";
        report.reason = "Executable version differs from quiver.lock";
      } else if (minVersion) {
        report.compatibility = lt(report.installedVersion, minVersion) ? "incompatible" : "compatible";
        report.status = report.compatibility;
      }
    }
  } catch (error) {
    report.status = "unknown";
    report.reason = `Installed version unknown: ${error instanceof Error ? error.message : String(error)}`;
  }

  if (typeof requirement !== "string" && (online || plan?.latest) && requirement.latest) {
    try {
      report.latestVersion = plan?.latest ?? (await latestRelease(requirement.latest.github)).version;
      const baseline = pin?.version ?? report.installedVersion;
      if (baseline) {
        report.freshness = lt(baseline, report.latestVersion) ? "outdated" : "current";
        if (report.freshness === "outdated" && ["present", "compatible"].includes(report.status)) report.status = "outdated";
      } else {
        report.freshness = "unknown";
      }
    } catch (error) {
      report.freshness = "unknown";
      if (!["incompatible", "missing"].includes(report.status)) report.status = "unknown";
      report.reason = [report.reason, `Latest version unknown: ${error instanceof Error ? error.message : String(error)}`].filter(Boolean).join(". ");
    }
  } else if (online) {
    report.reason = [report.reason, "No latest release source configured"].filter(Boolean).join(". ");
  }
  return report;
};

export const dependencyLabel = (item: DependencyReport): string => {
  const details = [
    item.managed ? `managed by Quiver${item.lockedVersion ? `, locked ${item.lockedVersion}` : ""}` : undefined,
    item.installedVersion ? `installed ${item.installedVersion}` : undefined,
    item.minVersion ? `requires >=${item.minVersion} (${item.compatibility})` : undefined,
    item.latestVersion ? `latest ${item.latestVersion}` : undefined,
    item.freshness === "not-checked" && item.installedVersion ? "freshness not checked" : undefined,
    item.reason,
  ].filter(Boolean);
  return `${item.id} dependency ${item.command}: ${item.status}${details.length ? ` — ${details.join("; ")}` : ""}`;
};
