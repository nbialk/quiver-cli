import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

// A repository's .env.local may supply placeholders for its MCP requests.
// It must never redirect user config/credential lookups or change PATH.
export const loadEnvLocal = (targetRoot: string): Record<string, string> => {
  const local: Record<string, string> = Object.create(null);
  const path = resolve(targetRoot, ".env.local");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return local;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(".env.local must be a regular file without hard links.");
  for (const rawLine of readFileSync(path, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    local[key] ??= value;
  }
  return local;
};

// Collect the distinct ${VAR} placeholder names referenced anywhere in a value
// (e.g. the selected MCP server definitions), in stable sorted order.
export const collectEnvVars = (value: unknown): string[] => {
  const found = new Set<string>();
  const visit = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(/\$\{([^}]+)\}/g)) found.add(m[1]!);
    } else if (Array.isArray(v)) {
      v.forEach(visit);
    } else if (v !== null && typeof v === "object") {
      Object.values(v).forEach(visit);
    }
  };
  visit(value);
  return [...found].sort((a, b) => a.localeCompare(b));
};

// Only direct MCP checks use resolved values. Generated files keep references.
export const interpolateEnvVars = <T>(
  value: T,
  local: Record<string, string>,
): T => {
  if (typeof value === "string") {
    return value.replace(/\$\{([^}]+)\}/g, (match, name: string) => {
      return process.env[name] ?? local[name] ?? match;
    }) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => interpolateEnvVars(v, local)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolateEnvVars(v, local);
    }
    return out as T;
  }
  return value;
};
