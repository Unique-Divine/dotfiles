# Herdr fork releases

Herdr UD 0.9.14 numbers the visible panes for jumping by key, like
`display-panes` in tmux. See the [release note](notes/0.9.14.md).

Herdr UD 0.9.13 keeps agent state visible and supports optional PR counts in
Prefix A. See the [release note](notes/0.9.13.md).

Herdr UD 0.9.12 brings in upstream v0.9.5 and 15 later fixes. It recovers
stalled SSH connections, protects saved layouts during shutdown, and fixes
a crash when moving a hyperlink across terminal pages. See the
[release note](notes/0.9.12.md).

Herdr UD 0.9.11 labels workspaces and machines in both native navigation
pickers, removes their tree bars, and adds `gg` and `G` to Go To. See the
[release note](notes/0.9.11.md).

Herdr UD 0.9.10 adds the CLI pane ID to Go to Agent and replaces Escape
with `:q` in both native navigation pickers. See the
[release note](notes/0.9.10.md).

Herdr UD 0.9.9 is based on upstream v0.9.3 and adds the built-in Dotfiles
updater. See the [release note](notes/0.9.9.md).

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

Run these commands from the dotfiles root.

```bash
just herdr-install                     # Build and install source
just herdr-install --ver source        # Explicit source installation
just herdr-install --get 0.9.13        # Cache a release and print its path
just herdr-install --ver 0.9.13        # Install a verified release
just herdr-install --check             # Check the sync version and PATH
```

Release commands accept `0.9.13`, `v0.9.13`, or `herdr-ud/v0.9.13`. They require
Bun and dependencies from `bun install`. Configured GitHub CLI authentication
is used when available. Public releases also support downloads without login.
Private repository access requires GitHub CLI and `gh auth login`. Cargo and
Zig are unnecessary for downloads.
Source installation requires Cargo and Python 3. Cargo fetches the
[pinned Ghostty library](../herdr/GHOSTTY.md). Only builds that compile
Ghostty itself need Zig 0.16.0.
No arguments selects source installation. Command `just sync` installs the
verified fork release 0.9.13. A later sync reuses a matching executable.

Downloads support Linux, WSL, and macOS on x86_64 and ARM64. Cached releases
live in `${XDG_CACHE_HOME:-$HOME/.cache}/herdr-ud/VERSION/ASSET/`.
Each entry contains the executable, metadata, and checksum manifest.
Repeated downloads check hashes before reuse. Damaged entries are downloaded
again. Delete a version directory to reclaim disk space.

Command `just herdr-install --check` verifies the cache and compares the
managed executable against its platform's release checksum. Run `just sync`
to repair a missing cache or a stale executable. If PATH selects another
Herdr, put `~/.local/bin` before it.

Installation checks the executable version and atomically replaces
`~/.local/bin/herdr`. Failed checks leave the installed binary intact.
Put `~/.local/bin` early in `PATH`. Existing sessions keep their loaded binary.
These commands do not restart them.

Run `herdr build-info --json` to see the installed version, source commit,
and update provider. Starting with Herdr UD 0.9.9, the in-app notice uses the
latest stable Herdr UD release from Dotfiles. Detach and run `herdr update`
to verify and install it. On Windows the updater installs the complete ZIP
with its bundled ConPTY runtime. Run `herdr channel set stable` to reset a
legacy preview setting without installing an update.

Download the Windows ZIP for 0.9.13 from the
[dotfiles release](https://github.com/Unique-Divine/dotfiles/releases/tag/herdr-ud/v0.9.13)
and verify the SHA-256 hash of `herdr-windows-x86_64.zip` against
`checksums.txt` from the same
dotfiles release. Keep `herdr.exe` and its bundled ConPTY files together.
Extract to a separate directory before replacing an installed copy.
Run `herdr.exe build-info --json` and compare its commit with the published
release metadata.

## Publish a Release

Update the Herdr package version in `herdr/Cargo.toml` and `herdr/Cargo.lock`,
add user-facing notes under `herdr-release/notes/VERSION.md`, and open a
release PR. The publisher combines those notes with the build provenance
for the GitHub release body and the uploaded `build-info.md`. After merging,
wait for the checks on the merged `main` commit. Fetch and verify that commit
before tagging it.

```bash
git fetch origin main
git show -s --oneline FETCH_HEAD
git tag -a herdr-ud/v0.9.13 FETCH_HEAD -m "Herdr UD 0.9.13"
git push origin herdr-ud/v0.9.13
```

The `CI` workflow requires the tag to match both Cargo files. It builds the
tagged source with pinned Rust and Ghostty versions, then publishes four Unix
binaries and a Windows x86_64 ZIP with the pinned ConPTY runtime and notices.
The local install commands support Linux, WSL, and macOS.

Assets include `checksums.txt`, `release-metadata.json`, and `build-info.md`
with the version, tag, source commit, upstream base, targets, and hashes.
Publication uses a draft after all build and packaging checks pass. Reruns can
finish a draft, but cannot overwrite published assets. These releases do not
become the dotfiles repository's general latest release.

## Verify a Release Candidate Before Merge

The [CI workflow](../.github/workflows/ci.yml) selects checks for PRs and
`main` pushes using [path filters](../.github/filters.yml). Changes under
`herdr/` run the default nextest suite on Ubuntu and the private D-Bus
shutdown test separately. Cargo files, Rust sources, vendored code, and
packaging inputs also trigger native builds. Changes confined to
`herdr-release/` run script checks without compiling Herdr.

| CI run | Native Herdr builds | Combined release bundle |
| --- | --- | --- |
| PR with native changes | Linux x86_64 | No |
| `main` push with native changes | Linux x86_64 and ARM64 | No |
| Weekly schedule or manual `weekly` | macOS x86_64 and ARM64, Windows x86_64 | No |
| Manual `full` | All five | Yes |
| `herdr-ud/*` tag push | All five | Yes |

[Native builds](../.github/workflows/herdr-native-build.yml) use the PR head
or pushed commit. They check the executable version, build metadata, and API
schema. The Windows job also packages and tests the bundled ConPTY runtime.

PRs run the schema tests in nextest. The x86_64 Linux release build also
runs them in release mode on `main`, full manual runs and tags. Only full
manual runs and tags upload the binaries.

Set the repository variable `HERDR_PR_RUNNER` to
`namespace-profile-ud-4cpu-8gbram` to run same-repository PR tests and Linux
x86_64 builds on Namespace. Each job has a separate cache volume for Cargo.
Keep approval required for all external contributors, since forks can change
workflow files. Other values and events use GitHub runners. Clear the variable
and start a fresh run if a Namespace job stays queued.

For timing comparisons, use the same commit and record each run attempt.
Use the Cargo and nextest durations in the test summary, the native
`Build locked Rust source` step duration and the separate shutdown step.
For queue delay, subtract each job's `created_at` from its `started_at`
in `gh api repos/Unique-Divine/dotfiles/actions/runs/RUN_ID/attempts/N/jobs`.
This excludes time waiting for prerequisite jobs.

For a complete candidate, select **Run workflow** on **CI**, choose the
branch and select `full`. Download `herdr-ud-VERSION-COMMIT` from the run's
Artifacts section. The bundle includes checksums and source metadata. Unix
binaries may need `chmod +x` after extraction.

Only a matching tag push in `Unique-Divine/dotfiles` can publish. The publish
job verifies uploaded hashes before making the release public. After verifying
the published assets, update `SYNC_VERSION` in `herdr-release/install.ts` in
a separate change.

To prepare a local directory containing all five built packages without calling
GitHub, run these commands from the source checkout:

```bash
bun run herdr-release/publish.ts validate
bun run herdr-release/publish.ts prepare herdr-ud/v0.9.13 release-assets
```

The first command prints the validated Cargo version. The second writes
checksums, release metadata, and build information using the checkout's commit.
It fails if the version does not match or any expected package is missing.

## Verify Tooling

```bash
bun test herdr-release
bun run herdr-release/publish.ts validate herdr-ud/v0.9.13
just test
bunx github-actionlint .github/workflows/ci.yml
```

Tests use generated files, a local HTTP server, and temporary destinations.
They do not publish releases or replace your installed Herdr. The tagged
workflow verifies platform builds and Microsoft signatures on the ConPTY files.
