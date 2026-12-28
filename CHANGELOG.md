# Changelog

## [3.1.0](https://github.com/nbialk/quiver-cli/compare/v3.0.1...v3.1.0) (2026-12-28)


### Features

* **mcp:** add a read-only Google Drive preset ([358291c](https://github.com/nbialk/quiver-cli/commit/358291c2abcd03cb490eb4bc767c1e485efba630))

## [3.0.1](https://github.com/nbialk/quiver-cli/compare/v3.0.0...v3.0.1) (2026-12-24)


### Documentation

* **brand:** add Quiver logos and icons ([#43](https://github.com/nbialk/quiver-cli/issues/43)) ([ccf0c37](https://github.com/nbialk/quiver-cli/commit/ccf0c376ac84f4c721dbe55ced6c5bfd66acbd29))

## [3.0.0](https://github.com/nbialk/quiver-cli/compare/v2.5.0...v3.0.0) (2026-12-24)

### ⚠ BREAKING CHANGES

* **runtime:** Quiver requires Node.js 22 or later. Upgrade local and CI runtimes before installing this version.
* **lockfile:** Existing installations keep their recorded sources. Upgrade all clients to Quiver 3 before sharing a lockfile that contains a new `builtin` MCP source.

### Features

* **MCP:** Browse 15 built-in servers with `quiver-cli available --type=mcp`. Run `quiver-cli connect <name>` for sign-in guidance and optional HTTP verification. Use `--personal` to keep selections local to a worktree. ([#42](https://github.com/nbialk/quiver-cli/pull/42))
* **plugins:** Manage verified release binaries and see update notifications at OpenCode startup. ([#41](https://github.com/nbialk/quiver-cli/pull/41))
* **CLI:** See compact status reports by default and use `--verbose` for details. ([#40](https://github.com/nbialk/quiver-cli/pull/40))

### Bug Fixes

* **deps:** Patch vulnerable dependencies and migrate to tar 8. ([#38](https://github.com/nbialk/quiver-cli/pull/38))

## [2.5.0](https://github.com/nbialk/quiver-cli/compare/v2.4.1...v2.5.0) (2026-12-19)


### Features

* **add:** support installing catalog packs ([e36e4b2](https://github.com/nbialk/quiver-cli/commit/e36e4b2f44803fd284e29f7a13d1fb003cfd7d96))

## [2.4.1](https://github.com/nbialk/quiver-cli/compare/v2.4.0...v2.4.1) (2026-12-14)


### Bug Fixes

* **ci:** scope tests to project and allow packaging timeout ([9415cfc](https://github.com/nbialk/quiver-cli/commit/9415cfce82c70a4c4b52c5958d84a375855a1ead))
* **ci:** use npm trusted publishing and allow release retries ([400bb24](https://github.com/nbialk/quiver-cli/commit/400bb24cda4c86500b872d3a9d46f08d633ee68a))

## [2.4.0](https://github.com/nbialk/quiver-cli/compare/v2.3.0...v2.4.0) (2026-11-23)


### Features

* **check:** report OpenCode V2 MCP connection status with --opencode-status ([651477a](https://github.com/nbialk/quiver-cli/commit/651477af66c616aabac9172a84c55bb58750367a))


### Documentation

* **opencode:** record the V2 compatibility plan ([9b9b30c](https://github.com/nbialk/quiver-cli/commit/9b9b30c08833472a6b122c78cd4a0bb3c8104c1a))

## [2.3.0](https://github.com/nbialk/quiver-cli/compare/v2.2.0...v2.3.0) (2026-09-10)


### Features

* **check:** stream progress and completed check results ([dc3a120](https://github.com/nbialk/quiver-cli/commit/dc3a1209cb817848eca9a11f0b44b6ae95fcc28b))
* **list:** show compact summaries with verbose source details ([47f623b](https://github.com/nbialk/quiver-cli/commit/47f623bca403ce531f6db5dcc102422554683b06))


### Bug Fixes

* **catalog:** parse nested skill versions and block scalar markers ([250f4dc](https://github.com/nbialk/quiver-cli/commit/250f4dc100e4c6e7bfa540945764f0a70905c6ed))

## [2.2.0](https://github.com/nbialk/quiver-cli/compare/v2.1.0...v2.2.0) (2026-09-10)


### Features

* **plugins:** report dependency versions in list and update ([e88c4d0](https://github.com/nbialk/quiver-cli/commit/e88c4d0968f039c2c8360f9980d2f89ebd279207))

## [2.1.0](https://github.com/nbialk/quiver-cli/compare/v2.0.0...v2.1.0) (2026-09-10)


### Features

* **check:** report source and plugin dependency updates ([ad6486d](https://github.com/nbialk/quiver-cli/commit/ad6486d2397b33fe5c33c5bba716a0c5bf5656a1))


### Bug Fixes

* **sources:** materialize internal GitHub symlinks ([d209b88](https://github.com/nbialk/quiver-cli/commit/d209b88cb7f191422a8b69333f38ea66464e9938))

## [2.0.0](https://github.com/nbialk/quiver-cli/compare/v1.3.1...v2.0.0) (2026-09-08)


### ⚠ BREAKING CHANGES

* **sources:** v1 lockfiles require migration before mutations. The bundled catalog and upstream command are removed. --yes no longer selects all entries, sync no longer accepts --providers, and check --accept requires an explicit entry or --all.

### Features

* **sources:** add per-entry installs and v2 lockfiles ([dabfca0](https://github.com/nbialk/quiver-cli/commit/dabfca01dbcd654126f4d35eb4bb555b24b23830))


### Bug Fixes

* **auth:** avoid mismatched OpenCode tokens ([f87324f](https://github.com/nbialk/quiver-cli/commit/f87324f6b6c43fc9b5ab0c0717a61027dbc4b74e))
* **catalog:** safeguard artifact materialization ([52c2463](https://github.com/nbialk/quiver-cli/commit/52c2463417fc4fdb42d30f0e7ec082599e2354af))


### Documentation

* **v2:** add source model rationale and upgrade guide ([b2521a4](https://github.com/nbialk/quiver-cli/commit/b2521a411016bbfc2d693cdfbfa2100a2fc1e1b2))

## [1.3.1](https://github.com/nbialk/quiver-cli/compare/v1.3.0...v1.3.1) (2026-09-01)


### Miscellaneous

* release 1.3.1 ([c4a27a5](https://github.com/nbialk/quiver-cli/commit/c4a27a595bc871d5e8e4083e6cfcf2b1c35a482a))

## [1.3.0](https://github.com/nbialk/quiver-cli/compare/v1.2.0...v1.3.0) (2026-08-31)


### Features

* **inspect:** add inspect command for MCP server tool details ([49e5982](https://github.com/nbialk/quiver-cli/commit/49e5982e462f7e56048dc575bd3f0db71d28acdc))
* **mcp:** record per-tool token estimates in lock snapshots ([e88d929](https://github.com/nbialk/quiver-cli/commit/e88d929d14a9d059f4b385f9faf64423bfa6ff51))

## [1.2.0](https://github.com/nbialk/quiver-cli/compare/v1.1.0...v1.2.0) (2026-08-31)


### Features

* **check:** reuse opencode OAuth tokens for MCP introspection ([efeb505](https://github.com/nbialk/quiver-cli/commit/efeb505400450faa0f8a16d94756ddda09d1ba18))

## [1.1.0](https://github.com/nbialk/quiver-cli/compare/v1.0.0...v1.1.0) (2026-08-31)


### Features

* add enable/disable commands to toggle MCP servers locally ([131b2ec](https://github.com/nbialk/quiver-cli/commit/131b2ec2bc1262aa76cfdc95b84f3b3b0095bf6f))

## [1.0.0](https://github.com/nbialk/quiver-cli/compare/v0.8.0...v1.0.0) (2026-07-30)


### ⚠ BREAKING CHANGES

* **auth:** drop login/logout in favor of env tokens and the gh CLI

### Features

* **auth:** drop login/logout in favor of env tokens and the gh CLI ([8bf5909](https://github.com/nbialk/quiver-cli/commit/8bf5909fac5891d437fd3e3b41c00122dc5705f9))
* **check:** fold status into check and add --offline mode ([c6ba7a1](https://github.com/nbialk/quiver-cli/commit/c6ba7a1fe44d740bab85bf8b444ae02f78171fcc))
* **opencode:** add managed plugin support ([#11](https://github.com/nbialk/quiver-cli/issues/11)) ([d85ec98](https://github.com/nbialk/quiver-cli/commit/d85ec9856ca28801913ee877321a5f528f9dc8b6))
* **update:** add --dry-run flag ([c334507](https://github.com/nbialk/quiver-cli/commit/c334507e8b5ca46d98e652a7cbee45eff992a14f))


### Code Refactoring

* **cli:** reject unknown flags and export a testable entry point ([7d35ee9](https://github.com/nbialk/quiver-cli/commit/7d35ee98a87c907d914d3794fb580004322b7e8f))
* **upstream:** collapse plain drift into one pull hint ([f2ea700](https://github.com/nbialk/quiver-cli/commit/f2ea700403d471e2b203d8ae34d48e4e6dcbede1))


### Documentation

* document providers, check --accept and =-style flags ([24391f4](https://github.com/nbialk/quiver-cli/commit/24391f4c4c1e01774c4d7351a83efeacae494843))

## [0.8.0](https://github.com/nbialk/quiver-cli/compare/v0.7.0...v0.8.0) (2026-06-24)


### Features

* **providers:** add command to change active config providers ([2fb2aec](https://github.com/nbialk/quiver-cli/commit/2fb2aec758d9cddc140273960362c148260038af))

## [0.7.0](https://github.com/nbialk/quiver-cli/compare/v0.6.0...v0.7.0) (2026-06-24)


### Features

* **check:** add --verbose and --accept flags ([ba7d0c9](https://github.com/nbialk/quiver-cli/commit/ba7d0c98fffb70273e688cee669ccaccb1c18093))
* **list:** align columns by visible width and add tool-count hint ([e371e93](https://github.com/nbialk/quiver-cli/commit/e371e939be3772a938bd41b1d852c7ef03c82051))


### Documentation

* add LICENSE, CONTRIBUTING and SECURITY ([0ee4419](https://github.com/nbialk/quiver-cli/commit/0ee4419212014f883e2073187809fe2f9d02b8f4))

## [0.6.0](https://github.com/nbialk/quiver-cli/compare/v0.5.0...v0.6.0) (2026-06-17)


### Features

* **version:** guard interactive commands against old Node ([1f42abe](https://github.com/nbialk/quiver-cli/commit/1f42abe886f59102a2b851dfa373854d8d47d471))


### Bug Fixes

* **init:** collect env vars only from selected MCP servers ([5c5084f](https://github.com/nbialk/quiver-cli/commit/5c5084fb5baaa812213f8a728a693bb0d03c1c66))

## [0.5.0](https://github.com/nbialk/quiver-cli/compare/v0.4.0...v0.5.0) (2026-06-17)


### Features

* **catalog:** add sentry, linear, and excalidraw MCP servers ([9f543b8](https://github.com/nbialk/quiver-cli/commit/9f543b89177e87ca3b8c898307ce5ba58b9b4a91))

## [0.4.0](https://github.com/nbialk/quiver-cli/compare/v0.3.0...v0.4.0) (2026-06-14)


### Features

* **commands:** add review command and refine cp commit assistant ([47ab3d9](https://github.com/nbialk/quiver-cli/commit/47ab3d9ad4fbac93ebe4691f5dc5c1853ce1715e))

## [0.3.0](https://github.com/nbialk/quiver-cli/compare/v0.2.0...v0.3.0) (2026-06-14)


### Features

* **cli:** notify when a newer version is available ([3d81668](https://github.com/nbialk/quiver-cli/commit/3d8166845e1bdc808a98c14aae20966fa604f928))

## [0.2.0](https://github.com/nbialk/quiver-cli/compare/v0.1.0...v0.2.0) (2026-06-13)


### Features

* **catalog:** add improve skill ([a86022f](https://github.com/nbialk/quiver-cli/commit/a86022fe826956dea779c715150be8313daf95b2))
* **check:** summarize how many entries were checked ([9f1c5e1](https://github.com/nbialk/quiver-cli/commit/9f1c5e18786cc1d8ed4f8e892d85b5f8cfb8b616))


### Bug Fixes

* **upstream:** abort when the catalog is not writable ([00aa545](https://github.com/nbialk/quiver-cli/commit/00aa545083ec4803781dd650ccc1d77233fe72bc))

## 0.1.0 (2026-06-13)


### Features

* **agents:** add posthog and langfuse MCP servers, switch context7/notion to HTTP ([506ca5b](https://github.com/nbialk/quiver-cli/commit/506ca5b1b4b4ec1f887cae801493b98a69f34555))
* **catalog:** restructure skills into categories with upstream origins ([75d9f51](https://github.com/nbialk/quiver-cli/commit/75d9f514e41600b764e4193d90e04311855d3581))
* **catalog:** support remote GitHub catalogs with token auth ([db12b4b](https://github.com/nbialk/quiver-cli/commit/db12b4be9bf102a3e9ab20315a0bcf16805cc427))
* **cli:** add command selection, change MCP default to none ([739740f](https://github.com/nbialk/quiver-cli/commit/739740f52579ae893fdcbef7b63729f90f062a19))
* **cli:** add list command with MCP tool counts ([52a9d6b](https://github.com/nbialk/quiver-cli/commit/52a9d6bfa4adc9af61924031cd80b98381987b1d))
* **cli:** add update command to pull catalog content into the repo ([0e921a6](https://github.com/nbialk/quiver-cli/commit/0e921a6aa523364546540931678ac37f9512917e))
* **cli:** add upstream pull to fetch skill updates into the catalog ([4c74a9c](https://github.com/nbialk/quiver-cli/commit/4c74a9c23cc6121c5ec8ffd85c57fa743fa98a7c))
* **cli:** add version command and -v/--version flags ([386b4bf](https://github.com/nbialk/quiver-cli/commit/386b4bffa54ed911e87eecbc4b8b03557d1ecd68))
* **cli:** interactive checkbox UI for MCP selection ([f7863e5](https://github.com/nbialk/quiver-cli/commit/f7863e533164478f12565c89db8af2c81835646b))
* **cli:** interactive MCP server selection on init ([9efb137](https://github.com/nbialk/quiver-cli/commit/9efb137c4095228f251218b3c89801fabdd69231))
* **cli:** interactive skill selection and grouped prompts ([9e90296](https://github.com/nbialk/quiver-cli/commit/9e902961b40e2c0582e4d56a5d76c4e5a2c582c5))
* **cli:** polish init UX with spinner and quiet sync summary ([8c1ad73](https://github.com/nbialk/quiver-cli/commit/8c1ad736f9bd8e816d8b736f19b1543ca754292e))
* **cli:** provider selection for generated configs ([6d33724](https://github.com/nbialk/quiver-cli/commit/6d33724246b42e00c487084c283b4e9b39b308ba))
* **cli:** rewrite nb-agents as quiver-cli in TypeScript ([0b5fa8b](https://github.com/nbialk/quiver-cli/commit/0b5fa8bf77024ec310061320c7a51496428573e7))
* portable nb-agents installer with skills, commands and sync ([4ebc7ed](https://github.com/nbialk/quiver-cli/commit/4ebc7ed8011f61f3fc32b1c7cf2a093de79d0ed9))
* **skills:** add consolidated posthog skill ([0123255](https://github.com/nbialk/quiver-cli/commit/01232558462bcbab46fbd504c6993af8bdb4eb7c))
* **skills:** add find-skills, agent-browser, and skill-creator ([f059581](https://github.com/nbialk/quiver-cli/commit/f059581244e2465d220624e64cabb8706d71fb1c))


### Code Refactoring

* **skills:** consolidate design skills into impeccable ([5fb95c9](https://github.com/nbialk/quiver-cli/commit/5fb95c9dfd71a9229a66437ed42b95f8c8e1a8a2))
* **skills:** remove deprecated normalize skill ([298c08a](https://github.com/nbialk/quiver-cli/commit/298c08ac399ce85d57d5132dfe7a5ad6abe0a45f))


### Documentation

* **agents:** list configured MCP servers in README ([fe3f08c](https://github.com/nbialk/quiver-cli/commit/fe3f08c7f9c7a70585d2da82a57835f5b77326fb))
* **readme:** add feature overview and quick start ([b49dfdd](https://github.com/nbialk/quiver-cli/commit/b49dfdd76a53b42f2e8b1d87f3439fa01f5fe031))
* **readme:** document quiver-cli commands, drift and secrets workflow ([d22335c](https://github.com/nbialk/quiver-cli/commit/d22335c26d5adef72f6a14e9711f48bd15eec0ff))
* **readme:** document update, list, upstream pull and provider selection ([09ae6c2](https://github.com/nbialk/quiver-cli/commit/09ae6c267bfeb9123c155c057ee416c107d61180))
