import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";

import { parseEntryId } from "../lockfile/schema.js";
import { assertSafeMutationPath } from "../path.js";
import { jsonDigest } from "./digest.js";
import { discoverMcp, type CatalogMcp } from "./discover.js";

const configRoot = (): string => {
  const xdg = process.env.XDG_CONFIG_HOME;
  return resolve(xdg && isAbsolute(xdg) ? xdg : resolve(homedir(), ".config"), "quiver");
};

export const personalCatalogRoot = (): string => resolve(configRoot(), "catalog");

export const assertSharedCatalog = (root: string): void => {
  const personal = personalCatalogRoot();
  if (resolve(root) === personal ||
      (existsSync(root) && existsSync(personal) && realpathSync(root) === realpathSync(personal))) {
    throw new Error("Use --personal for your private MCP catalog.");
  }
};

// Neither the project nor a checked-in catalog may opt a machine into a
// personal service. Keep the explicit selection and its snapshot in user space.
const selectionPath = (root: string): string =>
  resolve(configRoot(), "projects", `${jsonDigest(realpathSync(root)).slice(7)}.json`);

const readServers = (path: string): CatalogMcp[] => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  assertSafeMutationPath(configRoot(), path, "Personal MCP configuration");
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Personal MCP configuration must be a regular file.");
  try {
    const config = JSON.parse(readFileSync(path, "utf8"));
    const servers = config?.mcpServers;
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw new Error();
    const names = Object.keys(servers);
    if (new Set(names.map(name => name.toLowerCase())).size !== names.length ||
        names.some(name => !parseEntryId(`mcp:${name}`))) throw new Error();
    return discoverMcp({ mcpServers: servers });
  } catch {
    // JSON parser diagnostics can contain fragments of a private definition.
    throw new Error("Invalid personal MCP configuration. Check the mcpServers definitions in your user configuration.");
  }
};

export const personalCatalog = (): CatalogMcp[] => readServers(resolve(personalCatalogRoot(), "config.json"));
export const personalSelection = (root: string): CatalogMcp[] => readServers(selectionPath(root));

export const savePersonalSelection = (root: string, entries: CatalogMcp[]): void => {
  const path = selectionPath(root);
  assertSafeMutationPath(configRoot(), path, "Personal MCP selection");
  if (!entries.length) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}`;
  const mcpServers = Object.fromEntries(entries.map(({ name, server }) => [name, server]));
  try {
    writeFileSync(temp, JSON.stringify({ mcpServers }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
};

export const assertPrivateOutputs = (root: string, paths: string[]): void => {
  if (!paths.length) return;
  for (const path of paths) {
    assertSafeMutationPath(root, path, "Personal MCP output");
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error("Unsafe personal MCP output file.");
  }
  // git check-ignore (without --no-index) omits tracked paths and accounts
  // for nested ignore files and negated rules. Fail closed if Git cannot tell.
  try {
    const ignored = execFileSync("git", ["check-ignore", "-z", "--stdin"], {
      cwd: root, encoding: "utf8", input: paths.join("\0") + "\0", stdio: ["pipe", "pipe", "ignore"],
    }).split("\0").filter(Boolean);
    if (ignored.length === paths.length) return;
  } catch {
    // Fall through to one actionable diagnostic, without provider file data.
  }
  throw new Error("Personal MCPs require a Git worktree with all selected provider files untracked and ignored. Check .gitignore first.");
};
