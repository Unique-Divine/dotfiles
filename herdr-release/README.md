# Herdr fork releases

Herdr UD 0.9.11 labels workspaces and machines in both native navigation
pickers, removes their tree bars, and adds `gg` and `G` to Go To. See the
[release note](notes/0.9.11.md).

Herdr UD 0.9.10 adds the CLI pane ID to Go to Agent and replaces Escape
with `:q` in both native navigation pickers. See the
[release note](notes/0.9.10.md).

Run these commands from the dotfiles root. Herdr UD 0.9.9 is based on upstream
v0.9.3 and adds the built-in Dotfiles updater. See the [release
note](notes/0.9.9.md).

Version 0.9.8 adds Vim jumps to the native agent navigator opened with
`prefix+A`. Press `gg` to select the first agent and `G` to select the last.
In the search field, `ggG` types those characters.

Version 0.9.7 makes rename suggestions match the displayed tab number in both
keyboard and context-menu dialogs. Saving an unchanged suggestion preserves
the stored name. See [issue #72](https://github.com/Unique-Divine/dotfiles/issues/72).

Version 0.9.6 renumbers tab names beginning with one ASCII digit when tabs
close or move. It preserves suffixes and stable tab IDs. Multi-digit prefixes
such as `2026-notes` stay unchanged.

Version 0.9.5 fixes zero-based name suggestions in the keyboard and context-menu
tab-creation dialogs. See [issue #57](https://github.com/Unique-Divine/dotfiles/issues/57).

## Install or Download

```bash
just herdr-install                     # Build and install source
just herdr-install --ver source        # Explicit source installation
just herdr-install --get 0.9.9         # Cache a runnable release; print its path
just herdr-install --ver 0.9.9         # Install a verified release
just herdr-install --check             # Check the sync version and PATH
```

Release commands accept `0.9.9`, `v0.9.9`, or `herdr-ud/v0.9.9`. They require
Bun and dependencies from `bun install`. Configured GitHub CLI authentication
is used when available. Public releases also support downloads without login.
Private repository access requires GitHub CLI and `gh auth login`. Cargo and
Zig are unnecessary for downloads.
Source installation requires Cargo and Zig 0.16.0. Run `just mise-install`
to install Zig, or set `ZIG` to a Zig 0.16.0 executable.
No arguments selects source installation. Command `just sync` installs the
verified fork release 0.9.11. A later sync reuses a matching executable.

Downloads support Linux, WSL, and macOS on x86_64 and ARM64. Cached releases
live in `${XDG_CACHE_HOME:-$HOME/.cache}/herdr-ud/VERSION/ASSET/`.
Each entry contains the executable, metadata, and checksum manifest.
Repeated downloads check hashes before reuse; damaged entries are downloaded
again. Delete a version directory to reclaim disk space.

Command `just herdr-install --check` verifies the cache and compares the
managed executable against its platform's release checksum. Run `just sync`
to repair a missing cache or a stale executable. If PATH selects another
Herdr, put `~/.local/bin` before it.

Installation checks the executable version and atomically replaces
`~/.local/bin/herdr`. Failed checks leave the installed binary intact.
Put `~/.local/bin` early in `PATH`. Existing sessions keep their loaded binary;
these commands do not restart them.

Run `herdr build-info --json` to see the installed version, source commit,
and update provider. Starting with Herdr UD 0.9.9, the in-app notice uses the
latest stable Herdr UD release from Dotfiles. Detach and run `herdr update`
to verify and install it. On Windows the updater installs the complete ZIP
with its bundled ConPTY runtime. Run `herdr channel set stable` to reset a
legacy preview setting without installing an update.

The latest published Windows fork package is 0.9.9. Download it from the
[dotfiles release](https://github.com/Unique-Divine/dotfiles/releases/tag/herdr-ud/v0.9.9)
and verify the
`herdr-windows-x86_64.zip` SHA-256 against `checksums.txt` from the same
dotfiles release. Keep `herdr.exe` and its bundled ConPTY files together.
Extract to a separate directory before replacing an installed copy.
Run `herdr.exe build-info --json` and compare its commit with the published
release metadata.

## Publish a Release

Update the Herdr package version in `herdr/Cargo.toml` and `herdr/Cargo.lock`,
add user-facing notes under `herdr-release/notes/VERSION.md`, and open a
release PR. The publisher combines those notes with the build provenance
for the GitHub release body and the uploaded `build-info.md`. After merging it, wait for the merged
`main` checks, then tag that merged commit from an up-to-date `main` checkout:

```bash
git tag -a herdr-ud/v0.9.9 -m "Herdr UD 0.9.9"
git push origin herdr-ud/v0.9.9
```

Workflow `Herdr UD release` requires matching tag and Cargo versions. It builds
the tagged source using pinned Rust and Zig versions, then publishes four Unix
binaries and a Windows x86_64 ZIP with the pinned ConPTY runtime and notices.
These local install commands do not support native Windows.

Assets include `checksums.txt`, `release-metadata.json`, and `build-info.md`
with the version, tag, source commit, upstream base, targets, and hashes.
Publication uses a draft after all build and packaging checks pass. Reruns can
finish a draft, but cannot overwrite published assets. These releases do not
become the dotfiles repository's general latest release.

## Verify a Release Candidate Before Merge

PRs and main pushes use `.github/filters.yml` to select affected components.
Herdr Rust, vendored code, embedded assets, packaging inputs, and the native
build workflow trigger all five native platforms. Shared Bun dependencies,
documentation scripts, and release scripts run script checks without compiling
Herdr. Ordinary documentation changes skip native compilation. Changes to the
root CI orchestrator or shared filters verify every component.

Native builds use the exact PR head or pushed commit and run the same packaging
and executable smoke tests used for tag releases. The preparation job adds
checksums and source metadata to a combined artifact named
`herdr-ud-VERSION-COMMIT`. Download it from the workflow run's Artifacts section.
The native Unix asset may need `chmod +x` after extraction.

Use **Run workflow** on CI to force all component checks, including all five
native builds and preparation, for a selected branch. Manual runs never publish.

The publish check passes with a no-op on PRs, branch pushes, and manual runs.
Step-level conditions allow actual publication only for a `herdr-ud/*` tag push
in this repository after successful preparation. Publication downloads the
prepared bundle and checks uploaded hashes before making the release public.
Tag releases rebuild from the tagged commit and omit unrelated component checks.

To prepare a local directory containing all five built packages without calling
GitHub, run these commands from the source checkout:

```bash
bun run herdr-release/publish.ts validate
bun run herdr-release/publish.ts prepare herdr-ud/v0.9.9 release-assets
```

The first command prints the validated Cargo version. The second writes
checksums, release metadata, and build information using the checkout's commit.
It fails if the version does not match or any expected package is missing.

## Verify Tooling

```bash
bun test herdr-release
bun run herdr-release/publish.ts validate herdr-ud/v0.9.9
just test
bunx github-actionlint .github/workflows/ci.yml
```

Tests use generated files, a local HTTP server, and temporary destinations.
They do not publish releases or replace your installed Herdr. The tagged
workflow verifies platform builds and Windows signatures.
