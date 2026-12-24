import { resolve } from "node:path";

import type { McpServer } from "../catalog/discover.js";
import type { SelectedArtifacts } from "./selection.js";
import type { FileOutput, ManagedDir, SymlinkOutput } from "./fsops.js";
import { providerServers } from "./mcp.js";

export interface ProviderInputs {
  targetRoot: string;
  agentsRoot: string;
  selected: SelectedArtifacts;
  /** Preserve environment references until the client starts. */
  rawMcpServers: Record<string, McpServer>;
  claudeSettings: unknown;
  opencodeConfig: Record<string, unknown> | null;
  tuiConfig: Record<string, unknown> | null;
}

export interface ProviderPlan {
  files: FileOutput[];
  removeFiles: string[];
  symlinks: SymlinkOutput[];
  managedDirs: ManagedDir[];
}

const formatMcpJson = (servers: Record<string, McpServer>): string | null => {
  const mcpServers = providerServers(servers, "claude");
  if (Object.keys(mcpServers).length === 0) return null;
  return JSON.stringify({ mcpServers }, null, 2) + "\n";
};

export const planClaude = (inputs: ProviderInputs): ProviderPlan => {
  const { targetRoot, selected, rawMcpServers, claudeSettings } = inputs;
  const files: FileOutput[] = [];
  const removeFiles: string[] = [];

  if (claudeSettings) {
    files.push({
      path: resolve(targetRoot, ".claude/settings.json"),
      content: JSON.stringify(claudeSettings, null, 2) + "\n",
    });
  }

  const mcp = formatMcpJson(rawMcpServers);
  const mcpPath = resolve(targetRoot, ".mcp.json");
  if (mcp) files.push({ path: mcpPath, content: mcp });
  else removeFiles.push(mcpPath);

  const skillNames = selected.skills.map((s) => s.name);
  const commandFiles = selected.commands.map((c) => `${c.name}.md`);

  const symlinks: SymlinkOutput[] = [
    ...selected.skills.map((s) => ({
      path: resolve(targetRoot, ".claude/skills", s.name),
      target: s.absDir,
    })),
    ...selected.commands.map((c) => ({
      path: resolve(targetRoot, ".claude/commands", `${c.name}.md`),
      target: c.absPath,
    })),
  ];

  const managedDirs: ManagedDir[] = [
    {
      path: resolve(targetRoot, ".claude/skills"),
      expected: new Set(skillNames),
    },
    {
      path: resolve(targetRoot, ".claude/commands"),
      expected: new Set(commandFiles),
    },
  ];

  return { files, removeFiles, symlinks, managedDirs };
};
