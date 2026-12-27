# Building Herdr With libghostty-vt

Run these commands in `herdr/`. Cargo uses Python 3 to fetch the static
library for the Rust target. Public downloads need no GitHub login.

```sh
cargo build
just install-libghostty-vt          # Prefetch without compiling Herdr
just install-libghostty-vt --force  # Download again and verify before replacing
CARGO_NET_OFFLINE=true cargo test --locked
```

For an offline build, prefetch both the library and Rust dependencies with
`just install-libghostty-vt` and `cargo fetch --locked`. Set
`CARGO_NET_OFFLINE=true` so both Cargo and the downloader see the setting.
Cargo does not export `--offline` or `--frozen` to build scripts. The installer
recognizes those flags and `--config net.offline=true` on Linux when it can
read Cargo's arguments in
`/proc`. Use the environment variable for wrappers, other platforms or
settings stored in Cargo config files. To check the cache alone, run
`just install-libghostty-vt --offline`. Zig manages its own source downloads.

The [pin](vendor/libghostty-vt.release.json) records the source revision,
patched input fingerprint, build settings and SHA-256 for each target.
The installer checks the archive against that target's digest. The user
cache stores each version and target separately. On Linux the default path
is `~/.cache/herdr/libghostty-vt/VERSION/TARGET/`. macOS uses
`~/Library/Caches` and Windows uses `%LOCALAPPDATA%\Cache` as the cache root.
For a cross build, prefetch with `just install-libghostty-vt --target TRIPLE`.

## Build From Source

Install Zig 0.16.0 for these commands.

```sh
just build-libghostty-vt                 # Standalone vendored build
LIBGHOSTTY_VT_SOURCE=1 cargo build       # Build and link in Cargo's OUT_DIR
```

Cargo builds from source when the vendor tree, patches or Zig recipe change, or
when the release lacks a supported cross target. Set `ZIG` to select the
compiler. Explicit `LIBGHOSTTY_VT_OPTIMIZE`, `LIBGHOSTTY_VT_SIMD`,
`LIBGHOSTTY_VT_ZIG_SYSTEM_DIR` and `LIBGHOSTTY_VT_WINDOWS_LIBC` overrides
also select source builds. Unset overrides to resume using the pin.

## Update the Dependency

1. Start in a clean worktree. To replace the source distribution, run
   `python3 scripts/vendor_libghostty_vt.py --source-repo /path/to/ghostty`
   against a clean upstream checkout at the intended commit. This replaces
   the vendored tree. For a local fix, edit that tree directly.
2. Check each [patch inventory entry](vendor/libghostty-vt.patches.md).
   Reapply patches still needed, remove those fixed upstream and run the
   listed checks. Keep patch files under `vendor/patches/libghostty-vt/`.
   Run `python3 -m unittest scripts.test_vendor_libghostty_vt`.
3. Open the source PR. Check the [dependency matrix](../.github/workflows/libghostty-vt.yml)
   for GNU and MUSL Linux on x86_64 and ARM64, both Mac architectures and
   Windows x86_64 MSVC. For a manual repeat on a pushed branch, run
   `gh workflow run libghostty-vt.yml --ref BRANCH`. Review and merge
   the verified source. Ordinary builds use source during the transition.
   Herdr release tags require a matching pin.
4. From the reviewed `main` revision, publish a **new** version. Use the
   upstream version and increment the local revision for each rebuild.
   The example below assumes the next revision is `ud.2`.

   ```sh
   version=v1.3.2-ud.2
   gh workflow run libghostty-vt.yml --ref main -f publish=true -f version="$version"
   ```

5. Check the run's commit, seven builds and publication result. Create a
   pin PR from that revision. Download the generated manifest and compare
   the target hashes with the release checksums and provenance. Confirm
   `provenance.json` names the reviewed commit. From the repository root,
   run `gh release download "libghostty-vt/$version" -D "$tmp"` with
   `tmp=$(mktemp -d)`, then `(cd "$tmp" && sha256sum -c SHA256SUMS)`.
   Back inside `herdr/`, install the verified pin.

   ```sh
   cp "$tmp/libghostty-vt.release.json" vendor/
   python3 scripts/ghostty_inputs.py --check-pin
   just install-libghostty-vt --force
   just test
   ```

6. Review and merge the manifest after CI passes. The dependency tag is
   separate from `herdr-ud/v*`. Leave the application version and installer
   pin unchanged.

On the first day of each month at 03:23 UTC, 10:23 Bangkok time, the
workflow rebuilds the four Linux targets. To repeat that check, run
`gh workflow run libghostty-vt.yml --ref main -f linux_only=true`.
Neither run publishes assets or edits the pin.
