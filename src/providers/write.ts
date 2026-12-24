import { existsSync, lstatSync } from "node:fs";
import { basename, relative, resolve } from "node:path";

import type { Catalog, McpServer } from "../catalog/discover.js";
import { assertPrivateOutputs, personalSelection } from "../catalog/personal.js";
import { PROVIDERS, type Lockfile, type Provider } from "../lockfile/schema.js";
import { collectEnvVars } from "../secrets/interpolate.js";
import type { ProviderInputs, ProviderPlan } from "./claude.js";
import { planClaude } from "./claude.js";
import { planCodex } from "./codex.js";
import {
  applyOutputs,
  checkOutputs,
  type ApplyResult,
  type FileOutput,
  type ManagedDir,
  type SymlinkOutput,
} from "./fsops.js";
import { disabledMcpServers } from "./local-config.js";
import { mcpFiles } from "./mcp.js";
import { planOpenCode } from "./opencode.js";
import { resolveSelection } from "./selection.js";

export type { ApplyResult as WriteResult };

// A root path is safe to (re)link only when it is absent or already a symlink.
// Real files/dirs are user content and must never be replaced.
const isLinkable = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return true; // ENOENT - path is free
  }
};

const buildPlan = (
  targetRoot: string,
  catalog: Catalog,
  lock: Lockfile,
  onMissingEnv: (name: string) => void,
  onSkippedRootFile?: (name: string) => void,
  personalOnly = false,
): {
  targetRoot: string;
  files: FileOutput[];
  removeFiles: string[];
  removeDirs: string[];
  symlinks: SymlinkOutput[];
  managedDirs: ManagedDir[];
} => {
  const selected = resolveSelection(catalog, lock);

  // Locally disabled servers (.agents/config.local.json) are left out of all
  // generated provider configs - before env interpolation, so they also never
  // trigger missing-env warnings.
  const disabled = disabledMcpServers(targetRoot);
  if (disabled.size) {
    selected.mcp = selected.mcp.filter((m) => !disabled.has(m.name));
  }

  // Only shared servers need lock entries. Personal snapshots are owned by
  // the user and never enter materialization or shared env templates.
  const rawMcpServers: Record<string, McpServer> = {};
  for (const mcp of selected.mcp) rawMcpServers[mcp.name] = mcp.server;
  for (const name of collectEnvVars(rawMcpServers)) {
    if (!process.env[name]) onMissingEnv(name);
  }
  const personal = personalSelection(targetRoot);
  for (const { name, server } of personal) {
    if (Object.keys(catalog.config.mcpServers ?? {}).some(shared => shared.toLowerCase() === name.toLowerCase())) {
      throw new Error("Shared and personal MCP names conflict. Review `quiver-cli list --personal`.");
    }
    rawMcpServers[name] = server;
  }

  const agentsRoot = resolve(targetRoot, ".agents");
  const inputs: ProviderInputs = {
    targetRoot,
    agentsRoot,
    selected,
    rawMcpServers,
    claudeSettings: catalog.config.claude?.settings ?? null,
    opencodeConfig: catalog.config.opencode ?? null,
    tuiConfig: catalog.config.tui ?? null,
  };

  // Plan all providers; deselected ones (lockfile `providers`) contribute
  // removals instead of outputs, so switching tools cleans up their shims.
  const active: Provider[] = lock.providers?.length
    ? lock.providers
    : [...PROVIDERS];
  const planByProvider: Record<Provider, ProviderPlan> = {
    claude: planClaude(inputs),
    // A deselected provider may clean up only marker-owned TUI settings.
    opencode: planOpenCode(active.includes("opencode") ? inputs : { ...inputs, tuiConfig: null, rawMcpServers: {} }, lock),
    codex: planCodex(inputs),
  };
  const plans: ProviderPlan[] = [];
  const removeDirs: string[] = [];
  const removedOutputs: string[] = [];
  for (const provider of PROVIDERS) {
    const plan = planByProvider[provider];
    if (active.includes(provider)) {
      plans.push(plan);
    } else {
      removedOutputs.push(...plan.files.map((f) => f.path), ...plan.removeFiles);
      // Symlinks may point at directories; removePath (lstat-based) handles
      // them safely, so they go through removeDirs alongside the shim dirs.
      removeDirs.push(
        ...plan.symlinks.map((s) => s.path),
        ...plan.managedDirs.map((d) => d.path),
      );
    }
  }
  if (personal.length || personalOnly) {
    const paths = new Set(active.map(provider => resolve(targetRoot, mcpFiles[provider])));
    const files = plans.flatMap(plan => plan.files).filter(file => paths.has(file.path));
    const removeFiles = plans.flatMap(plan => plan.removeFiles).filter(path => paths.has(path) && existsSync(path));
    assertPrivateOutputs(targetRoot, [...files.map(file => file.path), ...removeFiles]);
    // Adding or removing a personal MCP must not clean up unrelated links,
    // user plugins, commands, preferences or provider directories.
    if (personalOnly) return { targetRoot, files, removeFiles, symlinks: [], removeDirs: [], managedDirs: [] };
  }

  // Root discovery symlinks (AGENTS.md, CLAUDE.md) when the catalog ships
  // them. Existing real files are user content: skip and report, never replace.
  const rootSymlinks: SymlinkOutput[] = [];
  const agentsMd = resolve(agentsRoot, "AGENTS.md");
  if (existsSync(agentsMd)) {
    const rootAgents = resolve(targetRoot, "AGENTS.md");
    for (const link of [
      { path: rootAgents, target: agentsMd },
      { path: resolve(targetRoot, "CLAUDE.md"), target: rootAgents },
    ]) {
      if (isLinkable(link.path)) rootSymlinks.push(link);
      else onSkippedRootFile?.(basename(link.path));
    }
  }

  return {
    targetRoot,
    files: plans.flatMap((p) => p.files),
    removeFiles: [...plans.flatMap((p) => p.removeFiles), ...removedOutputs],
    removeDirs,
    symlinks: [...rootSymlinks, ...plans.flatMap((p) => p.symlinks)],
    managedDirs: plans.flatMap((p) => p.managedDirs),
  };
};

export const writePersonalProviders = (targetRoot: string, catalog: Catalog, lock: Lockfile): ApplyResult =>
  applyOutputs(buildPlan(targetRoot, catalog, lock, () => {}, undefined, true));

export const writeProviders = (
  targetRoot: string,
  catalog: Catalog,
  lock: Lockfile,
): ApplyResult => {
  const missing = new Set<string>();
  const skipped = new Set<string>();
  const plan = buildPlan(
    targetRoot,
    catalog,
    lock,
    (n) => missing.add(n),
    (n) => skipped.add(n),
  );
  const result = applyOutputs(plan);
  if (catalog.config.tui && (!lock.providers?.length || lock.providers.includes("opencode"))) {
    console.warn("OpenCode: .opencode/tui.json applies to V1. V2 uses global CLI settings in $XDG_CONFIG_HOME/opencode/cli.json (default ~/.config/opencode/cli.json).");
  }
  if (missing.size) {
    console.warn(
      `Warning: export these variables in the client environment: ${[...missing].join(", ")}. ` +
        `Quiver checks can also read .env.local.`,
    );
  }
  if (skipped.size) {
    console.warn(
      `Warning: ${[...skipped].join(", ")} already exist(s) and is not managed by quiver - ` +
        `left untouched. Merge .agents/AGENTS.md manually if desired.`,
    );
  }
  return result;
};

// Render an ApplyResult as grouped, sorted lines with paths relative to the
// target root. Empty categories are omitted; returns [] when nothing changed.
export const formatWriteResult = (
  targetRoot: string,
  result: ApplyResult,
): string[] => {
  const rel = (p: string) => relative(targetRoot, p) || p;
  const lines: string[] = [];
  const groups: [string, string[]][] = [
    ["generated", result.generated],
    ["linked", result.linked],
    ["removed", result.removed],
  ];
  for (const [label, paths] of groups) {
    if (!paths.length) continue;
    lines.push(`  ${label}:`);
    for (const p of [...paths].map(rel).sort()) lines.push(`    - ${p}`);
  }
  return lines;
};

// Returns a list of human-readable mismatches (empty = in sync).
export const checkProviders = (
  targetRoot: string,
  catalog: Catalog,
  lock: Lockfile,
): string[] => {
  const plan = buildPlan(targetRoot, catalog, lock, () => {});
  return checkOutputs(plan);
};
