# Security Policy

## Reporting A Vulnerability

Please report security vulnerabilities privately. Do **not** open a public
issue for security-sensitive reports.

Use GitHub's [private vulnerability reporting](https://github.com/nbialk/quiver-cli/security/advisories/new)
("Report a vulnerability" under the repository's Security tab). We will
acknowledge your report and work with you on a fix and coordinated disclosure.

## Source Trust

V2 installs direct GitHub skills and custom catalog assets into committed local
`.agents/` content. The public default catalog is maintained in
[quiver-catalog](https://github.com/nbialk/quiver-catalog), not bundled with the
CLI. A catalog listing, commit pin or matching digest is not a security review.

- Review skill instructions, scripts, commands, plugins and MCP definitions
  before enabling them. Quiver does not execute direct skill scripts, but a
  provider agent may execute installed code with your permissions.
- Installed entries pin their own source, requested ref, commit and pristine
  digest. Catalog pointer changes affect new installs only. `--force` permits
  discarding local edits; it does not authorize retargeting a source.
- Missing refs, authentication failures, invalid downloads and unavailable
  sources are errors, not evidence of up-to-date content.
- A selected skill cannot contain symlinks. Digests cover file content and
  relative paths, not file modes. GitHub is the only remote host; LFS objects
  and submodules are not hydrated.
- V1 migration preserves legacy provenance as unverified. It does not establish
  that old bundled or curated content came unchanged from an original author.

## Baselines And Execution

Normal `check` is project-read-only. Explicit `check <id> --accept` or
`check --all --accept` records reviewed local baselines and successfully observed
MCP snapshots, never new pristine source digests. Accepted customizations remain
protected from later updates without destructive approval.

MCP snapshots expose changed descriptions and input schemas, including possible
tool-description poisoning; they do not prevent a malicious server from acting
or prove that an initial snapshot was safe. Missing, skipped or authentication-
blocked observations remain incomplete rather than certifying current tools.
Stdio introspection executes foreign code and requires `--introspect-stdio`.
`check --offline` skips live introspection, accesses no network and executes no
stdio MCP server. `init --empty` and `sync` also need no source network access.
Plugin requirements with version metadata run the installed executable's
configured version arguments directly (no shell), including during offline
checks. String requirements only check executable presence. Dependency release
lookups run during normal `check` when configured; they never install or upgrade
binaries. Normal checks also fetch assigned sources to detect updates, possibly
populating caches, without replacing project content or advancing source pins.
`--offline` disables both source and dependency release lookups.

## Managed plugin binaries

Review the release repository, executable and asset names before opting into
`managed.assets`. `init`, `add` and `update` can install executable code from
those public GitHub releases. `sync --install` restores only locked versions.
Quiver constructs the download URL, verifies each downloaded archive against
its locked SHA-256 digest, limits download and expansion sizes and stages just
the named regular file. It runs no installer scripts. A digest verifies bytes;
trust in a new release still depends on the publisher and GitHub.

Protect the per-user Quiver cache. The executable's local receipt detects
accidental changes; anyone who can replace both files can change what runs.
`check`, `list` and the OpenCode adapter can execute the installed program.
The generated server and terminal modules import the CLI runtime and may
query public GitHub release metadata once per day per repository. Set
`QUIVER_NO_UPDATE_NOTIFIER=1` in the OpenCode process environment to opt out.
Removing a plugin keeps verified cache entries available to other projects.

Installation uses per-entry staging and rollback for handled I/O failures, not
a global or crash-atomic transaction. Successful entries remain locked after
partial failures. Recovery directories `.quiver-stage-*` can contain previous
local content; keep them private and review retained backups before deleting
them. Repair generated provider output with `sync`.

## Secrets

- GitHub credentials are read from `GITHUB_TOKEN`, `GH_TOKEN` or the authenticated
  `gh` CLI. Quiver does not persist these tokens or write them to the lockfile or
  generated provider configuration. Use tokens scoped to required read access.
- MCP `${VAR}` placeholders resolve from `.env.local`. OpenCode output uses
  `{env:VAR}` references; Codex secret headers use `env_http_headers`. Do not put
  literal credentials in committed `.agents/config.json`.
- Keep `.env.local`, local overrides and generated provider files gitignored.
  Commit the installed `.agents/` source and `quiver.lock`, not secrets.
- OAuth introspection may read OpenCode's existing credentials. Quiver neither
  refreshes nor rewrites that credential store.
- Download caches may contain private source content. Protect the cache under
  `~/.cache/quiver/` or `$XDG_CACHE_HOME/quiver/`, including in shared CI runners.
  An update dry run may populate this cache while leaving the project unchanged.

## Supported Versions

Security fixes are applied to the latest released version on npm.
