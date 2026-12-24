import { builtinCatalog, builtinMcps } from "../catalog/builtin.js";
import { loadCatalog, type Catalog } from "../catalog/discover.js";
import { readSkillReferences, type SkillReference } from "../catalog/index.js";
import { DEFAULT_CATALOG_SOURCE, resolveCatalog, type ResolvedCatalog } from "../catalog/resolve.js";
import { PROVIDERS, type Lockfile } from "../lockfile/schema.js";
import { occupiedEntries } from "./install.js";
import type { SelectableCatalog } from "./select.js";

// Only the default discovery view uses the shipped MCP definitions. Reading
// an installed artifact or updating a recorded catalog source stays literal.
export const choices = async (locator: string, mcpOnly = false): Promise<{
  source: ResolvedCatalog;
  catalog: Catalog;
  references: SkillReference[];
}> => {
  if (locator === DEFAULT_CATALOG_SOURCE && mcpOnly) {
    return { source: { source: "builtin", root: "" }, catalog: builtinCatalog(), references: [] };
  }
  const source = await resolveCatalog(locator);
  const catalog = loadCatalog(source, locator === DEFAULT_CATALOG_SOURCE ? builtinMcps() : undefined);
  return { source, catalog, references: mcpOnly ? [] : readSkillReferences(source.root, catalog) };
};

// The picker and the read-only listing use metadata only. Never fetch
// referenced skills or probe MCP endpoints to decide what is selectable.
export const remaining = (
  targetRoot: string, lock: Lockfile, catalog: Catalog, references: SkillReference[],
): SelectableCatalog => {
  const providers = lock.providers?.length ? lock.providers : PROVIDERS;
  const skills = [...catalog.skills, ...references];
  const occupied = occupiedEntries(targetRoot, lock, !!skills.length, !!catalog.commands.length);
  const free = (id: string) => !occupied.has(id.toLowerCase());
  return {
    skills: skills.filter(({ name }) => free(`skill:${name}`)),
    commands: catalog.commands.filter(({ name }) => free(`command:${name}`)),
    mcp: catalog.mcp.filter(({ name }) => free(`mcp:${name}`)),
    plugins: catalog.plugins.filter(({ name, provider }) => free(`plugin:${name}`) && providers.includes(provider)),
  };
};
