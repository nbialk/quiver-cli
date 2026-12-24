import { valid } from "semver";

export interface VersionedRequirement {
  command: string;
  /** Defaults to ["--version"]. Executed directly, without a shell. */
  versionArgs?: string[];
  minVersion?: string;
  /** Repository whose latest published full release supplies the version. */
  latest?: { github: string };
  /** Opt in to verified GitHub release assets, keyed by platform-architecture. */
  managed?: { assets: Record<string, string> };
}

export type PluginRequirement = string | VersionedRequirement;
export type ManagedRequirement = VersionedRequirement & Required<Pick<VersionedRequirement, "managed" | "latest">>;

export const isManaged = (item: PluginRequirement): item is ManagedRequirement =>
  typeof item !== "string" && item.managed !== undefined;

export interface BinaryPin {
  github: string;
  tag: string;
  version: string;
  assets: Record<string, { name: string; digest: string }>;
}

export type BinaryPins = Record<string, BinaryPin>;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const releaseVersion = (tag: unknown): string | null =>
  typeof tag === "string" && /^v?\d+\.\d+\.\d+(?:\+[A-Za-z0-9.-]+)?$/.test(tag) ? valid(tag) : null;

// Pins are installation state, never part of the catalog or its adapter digest.
export function validateBinaryPins(value: unknown, requires: PluginRequirement[], label: string): asserts value is BinaryPins {
  const managed = requires.filter(isManaged);
  if (!record(value) || Object.keys(value).length !== managed.length) {
    throw new Error(`${label} must contain exactly one pin per managed executable`);
  }
  for (const { command, latest, managed: { assets } } of managed) {
    const pin = value[command];
    if (!record(pin) || pin.github !== latest.github || typeof pin.version !== "string" ||
        releaseVersion(pin.tag) !== pin.version || !record(pin.assets) ||
        Object.keys(pin.assets).length !== Object.keys(assets).length) {
      throw new Error(`${label}.${command} must match its managed requirement and release`);
    }
    for (const [target, name] of Object.entries(assets)) {
      const asset = pin.assets[target];
      if (!record(asset) || asset.name !== name || typeof asset.digest !== "string" ||
          !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
        throw new Error(`${label}.${command} requires a pinned SHA-256 digest for ${target}`);
      }
    }
  }
}

export function validatePluginRequirements(value: unknown, label = "Plugin requires"): asserts value is PluginRequirement[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  for (const [index, item] of value.entries()) {
    // Preserve the original string form; unsupported executable names are
    // reported as missing during check rather than changing old lockfile validity.
    if (typeof item === "string") continue;
    const field = `${label}[${index}]`;
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        typeof item.command !== "string" || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(item.command)) {
      throw new Error(`${field}.command must be an executable name without a path`);
    }
    if (item.versionArgs !== undefined && (!Array.isArray(item.versionArgs) ||
        item.versionArgs.some((arg: unknown) => typeof arg !== "string" || arg.includes("\0")))) {
      throw new Error(`${field}.versionArgs must be an array of strings without null bytes`);
    }
    if (item.minVersion !== undefined && (typeof item.minVersion !== "string" || !valid(item.minVersion))) {
      throw new Error(`${field}.minVersion must be a semantic version (for example 0.48.0)`);
    }
    if (item.latest !== undefined && (!item.latest || typeof item.latest !== "object" ||
        Array.isArray(item.latest) || typeof item.latest.github !== "string" ||
        !/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(item.latest.github) ||
        [".", ".."].includes(item.latest.github.split("/")[1]))) {
      throw new Error(`${field}.latest.github must be an owner/repository`);
    }
    if (item.managed !== undefined) {
      if (!item.latest || !record(item.managed) || !record(item.managed.assets) ||
          Object.keys(item.managed.assets).length === 0 || Object.hasOwn(Object.prototype, item.command) ||
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(item.command) ||
          Object.entries(item.managed.assets).some(([target, name]) =>
            !/^(darwin|linux)-(arm64|x64)$/.test(target) ||
            typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,200}\.tar\.gz$/.test(name))) {
        throw new Error(`${field}.managed needs latest.github and a map of target names to .tar.gz assets`);
      }
      const duplicate = value.some((other, i) => {
        const command = typeof other === "string" ? other : other?.command;
        return i !== index && typeof command === "string" && command.toLowerCase() === item.command.toLowerCase();
      });
      if (duplicate) throw new Error(`${field}.command duplicates a managed executable`);
    }
  }
}

export const requirementLabel = (requirement: PluginRequirement): string => typeof requirement === "string"
  ? requirement : `${requirement.command}${requirement.minVersion ? ` >=${requirement.minVersion}` : ""}` +
    (isManaged(requirement) ? ` (Quiver installs from ${requirement.latest.github})` : "");
