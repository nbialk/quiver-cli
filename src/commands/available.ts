import { matchingPreset } from "../catalog/builtin.js";
import { DEFAULT_CATALOG_SOURCE } from "../catalog/resolve.js";
import type { CliOptions } from "../cli.js";
import { emptyLockfile, lockfileExists, readLockfile } from "../lockfile/io.js";
import type { EntryType } from "../lockfile/schema.js";
import { authLabel, authMethod } from "../mcp/setup.js";
import * as ui from "../ui/prompts.js";
import { choices, remaining } from "./choices.js";
import type { SelectableCatalog } from "./select.js";

const availableChoices = async (options: CliOptions): Promise<SelectableCatalog> => {
  const { targetRoot, entryType } = options;
  const lock = readLockfile(targetRoot) ?? emptyLockfile(DEFAULT_CATALOG_SOURCE);
  const { catalog, references } = await choices(lock.catalog.source, entryType === "mcp");
  return remaining(targetRoot, lock, catalog, references);
};

export const available = async (options: CliOptions): Promise<void> => {
  const items = await availableChoices(options);
  const include = (type: EntryType) => !options.entryType || options.entryType === type;
  const item = (type: EntryType, name: string) => ({
    id: `${type}:${name}`, name, add: `quiver-cli add ${type}:${name}`,
  });
  const groups = {
    skills: include("skill") ? items.skills.map(s => ({
      ...item("skill", s.name), description: s.frontmatter.description, group: s.group,
    })).sort((a, b) => a.name.localeCompare(b.name)) : [],
    commands: include("command") ? items.commands.map(s => item("command", s.name)) : [],
    mcp: include("mcp") ? items.mcp.map(({ name, server, builtin }) => ({
      ...item("mcp", name), transport: server.transport, auth: authLabel(name, server), authMethod: authMethod(name, server),
      description: matchingPreset(name, server)?.description ?? null,
      source: builtin ? "builtin" : "catalog",
      connect: `quiver-cli connect mcp:${name}`,
    })) : [],
    plugins: include("plugin") ? items.plugins.map(p => ({ ...item("plugin", p.name), provider: p.provider })) : [],
  };
  const count = Object.values(groups).reduce((total, entries) => total + entries.length, 0);
  if (options.json) {
    console.log(JSON.stringify({ ok: true, count, ...groups }, null, 2));
    return;
  }
  const c = ui.palette();
  const lines: string[] = [];
  for (const [label, entries] of [
    ["Skills", groups.skills], ["Commands", groups.commands],
    ["MCP servers", groups.mcp], ["Plugins", groups.plugins],
  ] as const) {
    if (!entries.length) continue;
    const width = Math.min(34, Math.max(...entries.map(entry => entry.id.length)));
    lines.push(c.bold(`${label} · ${entries.length}`));
    for (const entry of entries) {
      const info = "auth" in entry ? `${entry.auth} · ${entry.transport}`
        : "provider" in entry ? entry.provider : "group" in entry ? entry.group : "";
      const description = "description" in entry ? entry.description?.replace(/\s+/g, " ").trim() : undefined;
      const line = `  ${entry.id.padEnd(width)}  ${info}`.trimEnd();
      const room = (process.stdout.columns ?? 100) - line.length - 3;
      lines.push(line + (description && room >= 16
        ? c.dim(` · ${description.length > room ? description.slice(0, room - 1) + "…" : description}`) : ""));
      if (options.verbose) lines.push(c.dim(`    ${entry.add}${"connect" in entry ? ` · ${entry.connect}` : ""}`));
    }
    lines.push("");
  }
  if (count) {
    if (!lockfileExists(options.targetRoot)) lines.push("Initialize this project first: quiver-cli init --empty");
    lines.push(`${count} available · quiver-cli add <id>`);
    if (groups.mcp.length) lines.push(`Setup and sign-in: quiver-cli connect <name>`);
  } else {
    lines.push("Nothing left to add for this selection.");
  }
  ui.block(lines);
};
