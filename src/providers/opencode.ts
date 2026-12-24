import { existsSync, lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { McpServer } from "../catalog/discover.js";
import type { Lockfile } from "../lockfile/schema.js";
import { isManaged } from "../plugins/requirements.js";
import { managedPluginFiles } from "./managed.js";
import type { ProviderInputs, ProviderPlan } from "./claude.js";
import type { FileOutput, ManagedDir, SymlinkOutput } from "./fsops.js";
import { userConfiguration } from "./connection.js";
import { providerServers } from "./mcp.js";

const formatOpenCodeJson = (
  servers: Record<string, McpServer>,
  overlay: Record<string, unknown> | null,
  path: string,
): string | null => {
  if (Object.keys(servers).length === 0 && !overlay) return null;
  const mcp = providerServers(servers, "opencode");
  const overlayMcp =
    overlay?.["mcp"] && typeof overlay["mcp"] === "object"
      ? (overlay["mcp"] as Record<string, unknown>)
      : {};
  // Keep old flat overlays readable. Native V2 servers and OAuth options
  // belong under mcp.servers, alongside any top-level MCP settings.
  const native = "servers" in overlayMcp || "timeout" in overlayMcp;
  const legacy = !native && Object.keys(overlayMcp).length > 0;
  const mergedMcp = legacy ? { ...overlayMcp, ...mcp } : {
    ...overlayMcp,
    servers: { ...(overlayMcp.servers as Record<string, unknown> | undefined), ...mcp },
  };
  const config = {
    ...overlay,
    $schema: "https://opencode.ai/config.json",
    ...(Object.keys(mcp).length || Object.keys(overlayMcp).length ? { mcp: mergedMcp } : {}),
  };
  // A byte-for-byte match for the previous flat output is still valid. Avoid
  // reporting drift solely because a client now prefers the V2 envelope.
  if (!overlay?.mcp && Object.keys(mcp).length && !("servers" in mcp) &&
      !Object.values(servers).some(s => s.transport === "http" && s.oauth !== undefined)) {
    const previous = JSON.stringify({ ...config, mcp }, null, 2) + "\n";
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink === 1 && readFileSync(path, "utf8") === previous) return previous;
  }
  return JSON.stringify(config, null, 2) + "\n";
};

export const planOpenCode = (inputs: ProviderInputs, lock?: Lockfile): ProviderPlan => {
  const {
    targetRoot,
    selected,
    rawMcpServers,
    opencodeConfig,
    tuiConfig,
  } = inputs;
  const files: FileOutput[] = [];
  const removeFiles: string[] = [];

  // Project-scoped V2 entries replace the whole global definition. Preserve
  // an existing registered client instead of shadowing it with empty env refs.
  const projectServers = Object.fromEntries(Object.entries(rawMcpServers).filter(([name, server]) =>
    !(server.transport === "http" && server.oauth && server.oauth.clientIdEnv &&
      userConfiguration(targetRoot, "opencode", name, server) === "configured")));
  const jsonPath = resolve(targetRoot, "opencode.json");
  const json = formatOpenCodeJson(projectServers, opencodeConfig, jsonPath);
  if (json) files.push({ path: jsonPath, content: json });
  else removeFiles.push(jsonPath);

  const tuiPath = resolve(targetRoot, ".opencode/tui.json");
  const tuiMarkerPath = resolve(targetRoot, ".opencode/.quiver-tui");
  if (tuiConfig) {
    files.push({
      path: tuiPath,
      content:
        JSON.stringify(
          { ...tuiConfig, $schema: "https://opencode.ai/tui.json" },
          null,
          2,
        ) + "\n",
    });
    files.push({ path: tuiMarkerPath, content: "managed by quiver\n" });
  } else if (existsSync(tuiMarkerPath)) {
    removeFiles.push(tuiPath, tuiMarkerPath);
  }

  const symlinks: SymlinkOutput[] = [
    ...selected.skills.map((s) => ({
      path: resolve(targetRoot, ".opencode/skills", s.name),
      target: s.absDir,
    })),
    ...selected.commands.map((c) => ({
      path: resolve(targetRoot, ".opencode/commands", `${c.name}.md`),
      target: c.absPath,
    })),
  ];

  const pluginDir = resolve(targetRoot, ".opencode/plugins");
  const packages: ManagedDir[] = [];
  const names = new Set<string>();
  for (const plugin of selected.plugins) {
    const entry = lock?.entries[`plugin:${plugin.name}`];
    if (plugin.requires.some(isManaged)) {
      const name = `quiver-${plugin.name}-managed`;
      const path = resolve(pluginDir, name);
      names.add(name);
      packages.push({ path, expected: new Set(["server.js", "tui.js"]) });
      files.push(...managedPluginFiles(targetRoot, path, plugin, entry?.type === "plugin" ? entry.binaries : undefined));
    } else {
      const name = `${plugin.name}${plugin.absPath.endsWith(".js") ? ".js" : ".ts"}`;
      names.add(name);
      symlinks.push({ path: resolve(pluginDir, name), target: plugin.absPath });
    }
  }

  const managedDirs: ManagedDir[] = [
    {
      path: resolve(targetRoot, ".opencode/skills"),
      expected: new Set(selected.skills.map((s) => s.name)),
    },
    {
      path: resolve(targetRoot, ".opencode/commands"),
      expected: new Set(selected.commands.map((c) => `${c.name}.md`)),
    },
    { path: pluginDir, expected: names },
    ...packages,
  ];

  return { files, removeFiles, symlinks, managedDirs };
};
