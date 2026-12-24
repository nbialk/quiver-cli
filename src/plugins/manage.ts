import type { PluginEntry } from "../lockfile/schema.js";
import type { PreparedEntry } from "../sources/entry.js";
import { cachedBinary, installBinaries } from "./binaries.js";
import { resolveBinaries } from "./releases.js";

export const installedBinaries = (entries: PreparedEntry[]) =>
  entries.flatMap(({ id, entry }) =>
    entry.type === "plugin"
      ? Object.entries(entry.binaries ?? {}).map(([command, pin]) => ({
          id,
          command,
          version: pin.version,
          github: pin.github,
        }))
      : [],
  );

// Populate the content-addressed cache before committing any new entries.
// A failed download can leave a verified cache object, never half a plugin.
export const prepareBinaries = async (
  entries: PreparedEntry[],
): Promise<void> => {
  for (const { id, entry } of entries) {
    if (entry.type !== "plugin") continue;
    await resolveBinaries(entry);
    await installBinaries(id, entry);
  }
};

export interface BinaryChange {
  command: string;
  from?: string;
  to: string;
  action: "install" | "update" | "restore" | "current";
}

export const planBinaries = async (
  entry: PluginEntry,
  previous: PluginEntry,
  retarget: boolean,
): Promise<BinaryChange[]> => {
  await resolveBinaries(entry, previous, retarget);
  return Object.entries(entry.binaries ?? {}).map(([command, pin]) => {
    const old = previous.binaries?.[command];
    const cached = cachedBinary(command, pin);
    return {
      command,
      from: old?.version,
      to: pin.version,
      action: !old
        ? "install"
        : old.github !== pin.github || old.version !== pin.version
          ? "update"
          : cached
            ? "current"
            : "restore",
    };
  });
};
