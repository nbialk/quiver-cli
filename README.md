# quiver-cli

Quiver V2 installs skills from direct GitHub sources, plus custom skills,
commands, provider plugins and MCP servers from catalogs. Each installed entry
has its own source pin and drift baseline. Runtime output remains native to
OpenCode, Claude Code and Codex; there is no extra agent runtime.

**Release status:** V2 is available as `quiver-cli@2.0.0` on npm.
For existing V1 projects, follow the [upgrade guide](docs/v2.md#upgrading-an-existing-project).

- Commit `.agents/` and `quiver.lock`. They are the project's local source of truth.
- Generate provider files with `sync`; do not edit or commit generated output.
- Use `check` for local consistency and available updates, and `update` to apply source changes.
- Catalog content lives in [quiver-catalog](https://github.com/nbialk/quiver-catalog),
  not in the CLI package.

## Why V2?

In V1, "up to date" meant matching the configured catalog. With the default
bundled catalog, external skill updates depended on a catalog import and a new
CLI release. V2 removes that bottleneck: external skills track their original
repositories, while custom and curated content stays in a separate catalog.
Each installation keeps its own source revision; updates remain explicit.

Read the [V2 guide](https://github.com/nbialk/quiver-cli/blob/main/docs/v2.md)
for the motivation, release highlights, breaking changes and upgrade walkthrough.

## Quick Start

Requires **Node.js 22 or later**. From the target repository, choose one setup:

```bash
quiver-cli init          # interactive entry and provider selection
quiver-cli init --empty  # alternative: local setup, no catalog fetch or network
```

`init --all` explicitly selects all eligible catalog entries. `--yes`/`-y`
confirms defaults, not selection of everything. Non-interactive selection needs
`--all` or `--empty`; JSON mode never opens a picker. Initialization preserves
existing local content and refuses to replace an existing lockfile.

```bash
quiver-cli add                         # browse remaining catalog entries
quiver-cli add mcp:context7            # select one entry
quiver-cli add pack:design             # install the design workflow and /design
quiver-cli add --all                   # explicitly select all remaining entries
quiver-cli add github:vercel-labs/agent-skills/skills/react-best-practices --name=react-performance
quiver-cli sync                        # local provider regeneration
quiver-cli check --offline             # local checks only
```

Commit `.agents/`, `quiver.lock` and the generated ignore rules, then restart
your provider to load its configuration. Keep `.env.local` and
`.agents/config.local.json` private and gitignored.

Catalogs can define installation shortcuts in a separate `packs.json`, e.g.
`{"design":["skill:design-workflow","command:design"]}`. `add pack:design`
resolves all members before installation and skips existing IDs. Run it again
to pick up new members. Update and remove individual entries by ID; packs
have no separate lock entry. In OpenCode, use `/design` with the current
context or `/design Review the checkout changes` for an explicit target.

## Sources And Pins

Direct skill sources use `github:owner/repo[/path][#ref]`. The selected directory
must contain `SKILL.md`; accompanying references and scripts are installed too.
Use `--name=<alias>` to choose the installed name without changing its source.

- No `#ref` tracks the repository's default branch, not an assumed `main`.
- A named branch or tag resolves that exact ref on installation and update.
- A full 40-character commit SHA is fixed. Quiver does not select semver ranges
  or automatically switch to a newer version tag.
- A unique bare name is accepted where an entry is expected. Disambiguate with
  `skill:name`, `command:name`, `plugin:name` or `mcp:name` when names overlap.

The default discovery source is `github:nbialk/quiver-catalog`. Its
`catalog.json` contains pointers to external skills; custom skills, commands,
plugins and MCP definitions live alongside it. `posthog-custom` is the curated
Quiver variant, not an unchanged copy of the original PostHog skills. Choose
an original source explicitly if that is what you want.

Catalog pointers are resolved afresh for **new installs only**. Installed entries
record their own repository/path, requested ref, resolved commit and pristine
source digest in `quiver.lock`. Changing a catalog alias never retargets an
installed entry, and its updates do not depend on that alias remaining available.

Teams can select a custom catalog at initialization:

```bash
quiver-cli init --catalog=github:acme/agent-catalog
quiver-cli init --catalog=github:acme/monorepo/tools/agents#stable
quiver-cli init --catalog=local:/absolute/path/agent-catalog
```

The locator points to the catalog directory itself; append `/.agents` only if
that is where the catalog actually lives. `local:` is for explicit absolute
development paths, never paths relative to the CLI package. Local installations
record their source root, path and digest; they do not invent a Git commit pin.

GitHub downloads use commit-addressed caches under `~/.cache/quiver/catalogs/`
(or `$XDG_CACHE_HOME/quiver/catalogs/`). Private sources require read access via
`GITHUB_TOKEN`, then `GH_TOKEN`, then an authenticated `gh` CLI, in that order.
Authentication, missing paths, invalid refs and rate limits are errors, never
evidence that an entry is up to date.

## Local Drift

`sync` reads installed `.agents/` content and regenerates provider files. It
does not fetch sources, advance pins or accept changed lockfile digests. A fresh
clone can use its committed local files without reaching the catalog. Use
`sync --verbose` to list generated, linked and removed paths.

Normal `check` is project-read-only. It compares content/config digests, provider
files, plugin binary requirements and observed MCP tool descriptions/schemas
against recorded baselines. It does not silently save a first MCP snapshot.
It also checks every selected skill, command, plugin adapter and MCP definition
against its recorded source, and queries configured external dependency releases.
This uses the same source comparison as `update --dry-run`, without applying
updates or advancing source pins. Source fetches may populate the download cache.

`check` shows problems and available updates, followed by one summary. A clean
run takes one line. Terminal progress disappears when the check finishes.
Use `check --verbose` (`-V`) for individual results as they arrive, full
diagnostics, tool changes and suggested commands. Use `--json` for scripts.

```text
✖ mcp:docs    Missing tool baseline
↑ plugin:rtk  Binary update available  0.50.0 → 1.4.0

Check incomplete · 1 issue · 1 update
```

Local integrity and source freshness are independent: an unchanged installation
can have an update available, and a customized entry can have an upstream update
that is blocked from automatic application. `check` compares upstream content to
the pristine source baseline, so local edits alone are not reported as updates.
Available updates are notices, not integrity failures. Source lookup failures
produce a nonzero exit code and an incomplete check; legacy/unverified sources
are explicitly unknown. Fixed commit pins are reported as pinned without looking
for newer commits. Named refs continue to follow their exact branch or tag.

```bash
quiver-cli check --json
quiver-cli check --offline
quiver-cli check mcp:context7 --verbose
quiver-cli check mcp:context7 --accept  # explicitly record the observed snapshot
quiver-cli check skill:cleanup --offline --accept
quiver-cli check --all --accept        # explicit acceptance for all entries
```

JSON `sourceUpdates` reports each selected source separately from local drift,
including `update-available`, `up-to-date`, `pinned`, `legacy`, `skipped` or `error`,
plus `localChanges` and `blocked` when applicable. Offline checks mark source
updates as skipped and do not certify freshness.

Acceptance updates only the selected local baseline and successfully observed
MCP snapshots. It does **not** change the pristine source digest, prove source
authenticity or approve later overwrites of accepted customizations. Missing or
unsafe local artifacts cannot be accepted.

`check --offline` skips all source and release lookups, performs no network access,
and runs no stdio MCP code. Configured local dependency version probes still run. Skipped,
missing-baseline or authentication-blocked MCP observations are reported as
incomplete, not current. In JSON output, inspect `complete` as well as `ok`:
an intentional offline skip can pass local checks without certifying live tools.
A missing baseline on a queried server, detected drift or an authentication
failure produces a nonzero exit code.

Stdio introspection requires `--introspect-stdio`, which permits running foreign
code. For OAuth-protected HTTP servers, Quiver can reuse OpenCode V1 credentials
read-only; it does not refresh them (`opencode mcp auth <name>` on V1).
After direct HTTP authorization fails, `check mcp:<name> --opencode-status`
reads the status of the same-named entry in the OpenCode V2 project. This opts
into opening the project, which may start plugins and local MCP servers.
OpenCode 2.3.2 returns neither the entry’s URL nor its tool schemas. A
`connected` or `needs_auth` status may therefore describe a different endpoint.
Compare the configured URLs before acting on that status. JSON reports expose
`opencodeStatus.sameNameStatus` (`null` if unavailable) and
`opencodeStatus.endpointVerified: false`. Status alone leaves the snapshot
incomplete and cannot replace a baseline, even with `--accept`. `inspect <name>` shows
recorded MCP tools, descriptions and estimated token cost without a source fetch.

## Source Updates

```bash
quiver-cli update --dry-run --json
quiver-cli update skill:react-performance
quiver-cli update skill:react-performance --source=github:acme/skills/react#stable --dry-run
```

Use `quiver-cli check` for a combined installation health and update report.
`update --dry-run` remains the exact application preview, including the effect of
`--force` or an explicit `--source`; `update` applies the planned changes.

`update [id]` resolves each installed entry's recorded source independently.
Without an ID it considers all installed entries. A dry run writes nothing in
the project, including the lockfile or provider files; it may populate caches.
Use `update --verbose` to also list unchanged and pinned entries.

Local edits, including previously accepted customizations, are preserved unless
you approve discarding them with `--force`. This is destructive content approval,
not permission to follow a different catalog pointer. Only a targeted
`update <id> --source=github:...` explicitly retargets an entry. An absolute
`--source=local:/path/to/artifact` is also supported for local development.

Application is staged per entry, with rollback for handled I/O failures. Entries
that succeed remain correctly locked if later entries fail. This is not a global
or crash-atomic transaction. If rollback itself fails, recovery backups are
retained under `.quiver-stage-*`; review the reported location before cleanup.
Provider generation is separate: repair derived output with `quiver-cli sync`.

## Migrating From V1

**Migration does not automatically connect old entries to upstream sources.**
Follow the [V2 upgrade walkthrough](https://github.com/nbialk/quiver-cli/blob/main/docs/v2.md#upgrading-an-existing-project)
to migrate metadata first and then review source assignments separately.

V1 projects can still `list`, `sync` and `check` their local installation without
fetching the former bundled catalog. Mutations of the lockfile require migration:

```bash
quiver-cli migrate --dry-run --json
quiver-cli migrate
```

Migration changes metadata only. Installed files, IDs, paths, local digests and
MCP snapshots stay unchanged. Historical origins remain explicitly **legacy and
unverified**; migration neither fetches content nor fabricates source digests.

An old `local:template/.agents` locator is preserved as historical provenance,
not reinterpreted relative to the new package and not automatically mapped to
quiver-catalog or an original author's repository. Legacy entries need a reviewed,
explicit `update <id> --source=github:...` before source updates are possible.
Use direct sources for new additions when the historical discovery catalog is
no longer available. Curated V1 content is never silently replaced by originals.

## Provider Output

Provider behavior is unchanged in V2: all providers consume local installed
content, not the discovery catalog or a live remote source.

| Artifact | OpenCode | Claude Code | Codex |
| -------- | -------- | ----------- | ----- |
| Skills | `.opencode/skills/*` links | `.claude/skills/*` links | native `.agents/skills` |
| Commands | `.opencode/commands/*` | `.claude/commands/*` links | not supported |
| MCP | `opencode.json` | `.mcp.json` | `.codex/config.toml` |
| Settings | `.opencode/tui.json` (V1 only) | `.claude/settings.json` | none |
| Plugins | `.opencode/plugins/*` links or generated V2 packages | none | none |
| Guide | `AGENTS.md` link | `CLAUDE.md` link | native `AGENTS.md` |

When `.agents/AGENTS.md` exists, root `AGENTS.md` links to it and `CLAUDE.md`
links to `AGENTS.md`, independently of provider selection. Ignore rules for
these generated guides are root-only, so nested source guides remain committable.

`init --providers=opencode,claude` selects providers explicitly; otherwise the
picker offers all three. `providers [a,b]` changes the stored selection and
regenerates output, cleaning deselected providers. `sync` uses that selection;
it no longer accepts `--providers`.

`.agents/config.json` holds MCP/plugin definitions and provider overlays:
`opencode` merges into `opencode.json`, `tui` becomes `.opencode/tui.json` for V1,
`claude.settings` becomes `.claude/settings.json`, and `shared` stays local.
OpenCode V2 reads global CLI settings from `$XDG_CONFIG_HOME/opencode/cli.json`
(default `~/.config/opencode/cli.json`); Quiver does not write this file.

### Managed plugin binaries

Quiver can install a plugin's executables alongside its adapter. For example,
with a catalog that declares managed RTK assets:

```bash
quiver-cli add plugin:rtk                # install the adapter and RTK
quiver-cli check plugin:rtk              # compare both with upstream now
quiver-cli update plugin:rtk --dry-run   # preview adapter and binary changes
quiver-cli update plugin:rtk             # apply the reviewed changes
quiver-cli sync --install                # restore exact pins after a fresh clone
```

For an existing PATH-based installation, preview and apply the plugin update
to adopt the catalog's managed definition. Review local adapter changes first.
Commit `.agents/` and `quiver.lock`. Each plugin's `binaries` records the
release tag, version, repository and SHA-256 digest of every configured asset.
Only the current host's archive is downloaded. Projects can use different
versions side by side, without changing Homebrew or the user's shell.

`sync` alone stays offline. `sync --install` retrieves missing locked archives
without looking up newer versions. The cache is under
`$XDG_CACHE_HOME/quiver/binaries` (default `~/.cache/quiver/binaries`).
Generated OpenCode files refer to the Quiver installation that created them;
run `sync` again if you move it. Use the same CLI for setup and checks.

At OpenCode V2 startup, Quiver looks for newer managed binary releases in
the background. Server and terminal UI share a 24-hour lookup cache per
repository, including failed attempts. The terminal shows an update toast;
the server logs the notice. Startup never installs a release or changes the
project. Set `QUIVER_NO_UPDATE_NOTIFIER=1` to disable these checks. CI also
skips them. Explicit online `check` and `update` bypass the startup cache.

`update --json` keeps `"scope": "adapter"` for the adapter status and lists
binary actions separately in `reports[].binaries`. A binary can change while
its adapter is current. Managed `pluginDependencies` include `managed: true`
and `lockedVersion`. `check` and `list` run the pinned executable's version
probe and report a missing binary or a mismatch even if another version is
available on `PATH`.

### Plugin Dependency Versions

Plugin `requires` entries can remain strings (presence checks only), use
version metadata for external executables, or opt into installation with
`managed.assets`. An example catalog definition:

```json
{
  "plugins": {
    "rtk": {
      "provider": "opencode",
      "sourcePath": "plugins/opencode/rtk.ts",
      "requires": [
        {
          "command": "rtk",
          "versionArgs": ["--version"],
          "minVersion": "0.27.2",
          "latest": { "github": "rtk-ai/rtk" },
          "managed": {
            "assets": {
              "darwin-arm64": "rtk-aarch64-apple-darwin.tar.gz",
              "darwin-x64": "rtk-x86_64-apple-darwin.tar.gz",
              "linux-arm64": "rtk-aarch64-unknown-linux-musl.tar.gz",
              "linux-x64": "rtk-x86_64-unknown-linux-musl.tar.gz"
            }
          }
        }
      ]
    }
  }
}
```

The minimum above is illustrative. A managed adapter exports
`withBinaries(paths)`, returning an OpenCode V2 plugin with a `setup` method.
`paths` maps command names to verified absolute paths. Use those paths for
child processes and configure the shell hook if a tool emits bare commands.
Managed tools require a public GitHub repository, stable semantic release tags
and fixed `.tar.gz` asset names. Each archive must contain a regular file
named after the command at its root. macOS and Linux on arm64 and x64 are
supported. Unsupported targets, missing digests, in-place release replacement
and downgrades fail closed. Review the [security policy](SECURITY.md) before
adding a source.

Omit `managed` to continue using `PATH`. Version probes default to
`["--version"]` arguments, directly without a shell, with a five-second timeout
and a 64 KiB output limit. Version output must contain a full semantic version;
prereleases retain their SemVer ordering. `minVersion` and `latest` are optional.
Strings such as `"requires": ["rtk"]` still perform only presence checks.
Both forms are preserved in the lockfile, and `list` displays minimum versions.

```bash
quiver-cli check plugin:rtk --offline -V    # installed version + minimum, no release lookup
quiver-cli check plugin:rtk                 # also compare against the latest GitHub release
quiver-cli check --json
```

Normal `check` queries GitHub's latest published full release for configured
repositories. `--offline` skips release and source lookups while still running
configured local version probes. No extra update-check flag is needed.
`check --verbose` reports missing, incompatible, outdated, present/compatible and unknown
states with installed and latest versions when available. A dependency marked
outdated can still meet its configured minimum. Missing or incompatible binaries,
failed version probes, and failed configured release lookups make `check` exit
with code 1. Compatible-but-outdated binaries produce an update notice without
failing the check. Unknown version observations mark the check incomplete.

JSON `pluginDependencies` contains each dependency's `status`, `compatibility`,
`freshness`, and observed versions; the existing `pluginRequirements` field
continues to list missing executables. Unconfigured string requirements are
explicitly presence-only; they do not certify a version or release freshness.
Object requirements without `latest` still check versions and minimums, but
explicitly report that release freshness was not checked.
Lookup failures (including rate limits or non-semver release tags) are reported
as unknown. Quiver leaves external, PATH-based tools under their existing
package manager's control. After editing local metadata, review it and use
`quiver-cli check plugin:rtk --offline --accept` to record the local baseline.

### Local Provider Overrides

`disable mcp:<name>` and `enable mcp:<name>` only change gitignored
`.agents/config.local.json` and generated output. They preserve committed config,
pins and snapshots. `list` marks disabled servers, and `check` skips their live
introspection. `remove <id>` removes an installation; local changes require
explicit `--force` approval. `rm` and `ls` remain aliases for `remove` and `list`.

MCP `${VAR}` placeholders use `.env.local`. Generated OpenCode configuration uses
`{env:VAR}`; Codex uses `env_http_headers` for secret headers. Example env files
contain variable names, not credentials. Never commit real secrets or generated
provider files.

## Limits And Safety

- GitHub is the only remote source host. Quiver does not hydrate Git LFS objects
  or submodules.
- Symlinks inside a selected skill are unsupported. Digests cover file bytes
  and relative paths, not executable bits or other file modes.
- Quiver copies direct skill scripts but does not execute them. Provider agents
  may execute installed scripts, commands or plugins; installation is not a
  security guarantee. Review sources and updates before enabling them.
- MCP snapshots expose changes, including possible tool-description poisoning;
  they do not certify a server as safe. See [SECURITY.md](SECURITY.md).

Run `quiver-cli help` for command-specific flags. Value options require `=`,
for example `--name=alias` or `--source=github:owner/repo/path#ref`. There is no
`upstream` or `outdated` command; use `check` to discover updates and
`update --dry-run` to preview applying them.
`version` reports the installed CLI version locally. Optional npm update notices
after online install/update operations can be disabled with
`QUIVER_NO_UPDATE_NOTIFIER=1`; local/offline commands do not trigger them.

## Development

```bash
pnpm install
pnpm typecheck
pnpm vitest run test/package.test.ts
pnpm build
node bin/quiver-cli.mjs help
```

The npm package includes `bin/` and `dist/`, plus npm's standard package metadata,
README and license. It contains no bundled catalog or skill payloads. Contribute
catalog changes to [quiver-catalog](https://github.com/nbialk/quiver-catalog), not
this repository's installed `.agents/`. See [CONTRIBUTING.md](CONTRIBUTING.md).
