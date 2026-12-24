import { personalCatalog, personalSelection, savePersonalSelection } from "../catalog/personal.js";
import type { CliOptions } from "../cli.js";
import { readLockfile, requireV2Lockfile } from "../lockfile/io.js";
import { parseEntryId } from "../lockfile/schema.js";
import { authLabel, authMethod } from "../mcp/setup.js";
import { writePersonalProviders } from "../providers/write.js";
import * as ui from "../ui/prompts.js";
import { occupiedEntries } from "./install.js";
import { inspectLocalEntries } from "./locksync.js";

export const personal = async (command: string, options: CliOptions): Promise<void> => {
  const root = options.targetRoot;
  const lock = readLockfile(root);
  if (!lock) throw new Error("Run `quiver-cli init` first.");
  const current = personalSelection(root);
  if (command === "list") {
    const mcp = current.map(({ name, server }) => ({
      name, transport: server.transport, auth: authLabel(name, server), authMethod: authMethod(name, server),
      connect: `quiver-cli connect mcp:${name} --personal`,
    }));
    if (options.json) console.log(JSON.stringify({ ok: true, personal: true, mcp }));
    else ui.block([`Personal MCPs · ${mcp.length}`, ...mcp.map(item => `  ${item.name} · ${item.auth} · ${item.connect}`)]);
    return;
  }
  requireV2Lockfile(lock);
  const id = options.positionals[0]!;
  const parsed = parseEntryId(id);
  if (parsed?.type !== "mcp" || !["add", "remove"].includes(command)) {
    throw new Error("Select one personal mcp:<name>.");
  }
  const present = current.some(item => item.name === parsed.name);
  const adding = command === "add";
  if (adding !== present) {
    const { catalog, unsafe } = inspectLocalEntries(root, lock);
    if (unsafe.length) throw new Error("Resolve unsafe project files before changing personal MCPs.");
    const next = current.filter(item => item.name !== parsed.name);
    if (adding) {
      if (occupiedEntries(root, lock, false, false).has(id.toLowerCase())) {
        throw new Error("This name is already in use. Choose a different personal MCP name.");
      }
      const item = personalCatalog().find(entry => entry.name === parsed.name);
      if (!item) throw new Error("Unknown personal MCP. Run `quiver-cli available --personal`.");
      next.push(item);
    }
    savePersonalSelection(root, next);
    try {
      writePersonalProviders(root, catalog, lock);
    } catch (error) {
      savePersonalSelection(root, current);
      throw error;
    }
  }
  if (options.json) {
    console.log(JSON.stringify({ ok: true, personal: true, id, installed: adding, changed: adding !== present }));
  } else if (adding) {
    await ui.success(`${present ? "Already added" : "Added"} ${id} locally. Setup: quiver-cli connect ${id} --personal`);
  } else {
    await ui.info(`${id} ${present ? "removed locally" : "is not installed locally"}.`);
  }
};
