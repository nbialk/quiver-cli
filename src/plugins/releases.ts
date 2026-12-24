import { Readable } from "node:stream";
import { lt, valid } from "semver";
import { jsonDigest } from "../catalog/digest.js";
import { isGithubRepo, readBounded } from "../github/api.js";
import type { PluginEntry } from "../lockfile/schema.js";
import {
  isManaged,
  releaseVersion,
  validateBinaryPins,
  type BinaryPin,
  type BinaryPins,
  type ManagedRequirement,
} from "./requirements.js";

// Release checks never send a token or follow a catalog-provided URL.
export const latestRelease = async (repo: string) => {
  if (!isGithubRepo(repo)) throw new Error("Invalid GitHub release repository");
  const signal = AbortSignal.timeout(5000);
  const response = await fetch(
    `https://api.github.com/repos/${repo}/releases/latest`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      signal,
    },
  );
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`GitHub release lookup failed (HTTP ${response.status})`);
  }
  const bytes = await readBounded(
    Readable.fromWeb(response.body),
    2 * 1024 * 1024,
    signal,
  );
  const release: unknown = JSON.parse(bytes.toString("utf8"));
  if (
    !release ||
    typeof release !== "object" ||
    !("tag_name" in release) ||
    typeof release.tag_name !== "string" ||
    ("draft" in release && release.draft) ||
    ("prerelease" in release && release.prerelease)
  ) {
    throw new Error("GitHub returned no published full release");
  }
  const version = valid(release.tag_name);
  if (!version) throw new Error("Latest release tag is not a semantic version");
  return {
    tag: release.tag_name,
    version,
    assets:
      "assets" in release && Array.isArray(release.assets)
        ? release.assets
        : [],
  };
};

const resolvePin = async (
  requirement: ManagedRequirement,
  previous?: BinaryPin,
): Promise<BinaryPin> => {
  const github = requirement.latest.github;
  const { tag, version, assets } = await latestRelease(github);
  if (
    !releaseVersion(tag) ||
    (requirement.minVersion && lt(version, requirement.minVersion))
  ) {
    throw new Error(
      `${github}: release ${tag} is not a supported stable version`,
    );
  }
  if (previous && lt(version, previous.version)) {
    throw new Error(
      `${github}: refusing to downgrade ${previous.version} to ${version}`,
    );
  }
  const pinned = Object.entries(requirement.managed.assets).map(
    ([target, name]) => {
      const matches = assets.filter((asset) => asset?.name === name);
      const digest: unknown = matches[0]?.digest;
      if (
        matches.length !== 1 ||
        typeof digest !== "string" ||
        !/^sha256:[a-f0-9]{64}$/.test(digest)
      ) {
        throw new Error(
          `${github}@${tag}: expected one ${name} asset with a SHA-256 digest`,
        );
      }
      return [target, { name, digest }] as const;
    },
  );
  const pin = { github, tag, version, assets: Object.fromEntries(pinned) };
  if (
    previous?.version === version &&
    jsonDigest(previous) !== jsonDigest(pin)
  ) {
    throw new Error(
      `${github}@${tag}: release assets changed for a locked version; review the release`,
    );
  }
  return pin;
};

// Resolve every supported platform together. Checking out the lockfile on a
// different host must never require accepting a new release or new checksums.
export const resolveBinaries = async (
  entry: PluginEntry,
  previous?: PluginEntry,
  retarget = false,
): Promise<void> => {
  const managed = entry.requires.filter(isManaged);
  const pins: BinaryPins = {};
  if (!retarget) {
    for (const [command, pin] of Object.entries(previous?.binaries ?? {})) {
      if (
        !managed.some(
          (item) =>
            item.command === command && item.latest.github === pin.github,
        )
      ) {
        throw new Error(
          `${command}: managed source changed or was removed. Review it and select an explicit --source.`,
        );
      }
    }
  }
  for (const item of managed) {
    const old = previous?.binaries?.[item.command];
    pins[item.command] = await resolvePin(
      item,
      old?.github === item.latest.github ? old : undefined,
    );
  }
  if (managed.length) {
    validateBinaryPins(pins, entry.requires, "binaries");
    entry.binaries = pins;
  }
};
