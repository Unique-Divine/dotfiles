# Herdr Fork Provenance

This directory contains Unique Divine's fork of
[upstream Herdr](https://github.com/herdrdev/herdr).

- Upstream version: `v0.9.5`
- Upstream commit: `2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01`

The pre-sync tree came from Dotfiles commit
`02cb122ca01a9a66e48949bff61ef605a2b74488`, based on upstream commit
`7b116c05bfda646af39d2524c54e70c751f57ee8`.

## Local changes

- The keybinding range `prefix+0..8` selects tabs starting at zero. Generated
  labels in the tab bar, mobile UI, navigator, keybinding help, and tab-creation
  dialogs use that display base. Tab names beginning with one ASCII digit use
  their current position as the prefix and keep the remaining text exactly.
  Closing or moving tabs updates these labels, including names such as
  `3-nibi-web`. Stored custom names and stable public API IDs stay unchanged.
  API labels use the server's shortcut base. Each TUI applies the base from
  its effective shortcuts, including when a remote TUI uses local shortcuts.
  Multi-digit prefixes such as `2026-notes` stay unchanged, as do names
  beginning with whitespace, a sign, or non-ASCII digits. The client snapshot
  retains original custom names so each client can apply its display base.
- Native SSH uses the server keymap by default. Pass
  `--remote-keybindings local` for the typing machine's bindings. Remote
  sidebar preferences are stored separately by target and session.
- A whole tab can move between workspaces. Attached clients keep focus on
  the transferred terminal.
- Codex managed starts and restores pass `--no-daemon` so session hooks use
  the launching pane's environment. Upstream removed the turn hooks in
  v0.9.5, but SessionStart still reports the native chat identity. The Zsh
  wrapper covers manual launches inside Herdr. The shared daemon can
  otherwise report another pane's session.
- A restored agent that quits within 60 seconds, before it reports its chat,
  is resumed by its chat ID in the same shell. `src/terminal/resume_attempt.rs`
  holds the chat's identity and retry timing until the agent stays up, and
  session saves use it when the live identity is gone. A pane without a chat ID
  gets its command once, as upstream does.
- On Linux, guarded Codex prompts check the terminal, chat and composer.
  Guarded keys also require the revision returned by a read. Both paths
  recheck for intervening activity at the PTY writer.
- `prefix+A` opens Go to Agent with pane IDs and digit shortcuts for up to
  ten ready targets. In both navigators, `gg` and `G` jump outside search.
  Use `:q` to close. Escape leaves the menu open.
- The optional `display_panes` binding draws tmux-style numbers over the
  visible panes. A digit or a letter from `a` to `p` focuses a pane, and `q`
  closes the numbers. The client owns the overlay, so the server and wire
  protocol are unchanged.
- Go To and Go to Agent head workspaces with `<id>=<name>`, adding
  `, machine=<label>` when machines are saved. A machine has its own row only
  when it has no workspace to show. Pane rows use blank indentation instead of
  upstream's tree connectors.
- The local `justfile` omits upstream installer and release-workflow tests,
  whose packaging and CI files are excluded. The manifest-check tests use the
  v0.9.5 published Grok fixture and synthetic staged manifests.
- The SIGWINCH integration test checks the platform's startup color query;
  WSL deliberately omits ANSI palette queries.
- The local `CLAUDE.md` convention is retained.

The tree keeps the Rust application, workspace crates, tests, embedded assets,
API schema, maintenance tools, and vendored terminal
libraries. It excludes the Astro website, release CI, distribution installers,
non-Windows packaging, Nix files, website drafts and snapshots, and the
plugin-worker app.
The embedded Windows installer and release metadata remain under `distribution/`
because the application and its tests compile them into the binary. The local
`rustfmt.toml` keeps upstream formatting instead of inheriting dotfiles settings.
Cargo uses [pinned libghostty-vt archives](GHOSTTY.md) by default.
Building the vendored library from source requires Zig 0.16.0.

## Updating

Clone upstream separately. Compare its desired tag, the recorded upstream
commit, and this tree with a three-way merge. Pass the recorded commit as
the explicit merge base because upstream release tags can diverge.
Port local behavior to renamed
modules rather than restoring old modules. Keep the exclusions above, and run
`just ci` and the local restart smoke test before
installing with `just herdr-install` from the dotfiles root.
The fork's `herdr update` and
update notices use stable `herdr-ud/v*` releases from Dotfiles. Keep the
fork version independent of the upstream tag during a sync.

Run tests outside inherited Herdr caller context, particularly
`HERDR_STARTUP_CWD`, which otherwise creates an unexpected initial workspace
in upstream integration tests. For example:

```bash
env -u HERDR_ENV -u HERDR_SOCKET_PATH -u HERDR_CLIENT_SOCKET_PATH \
  -u HERDR_SESSION -u HERDR_STARTUP_CWD -u HERDR_PANE_ID \
  -u HERDR_TAB_ID -u HERDR_WORKSPACE_ID NEXTEST_TEST_THREADS=4 just ci
```

## Fork Releases

The version in `Cargo.toml` identifies the fork package. The upstream
baseline and fork version progress independently. Run `herdr build-info
--json` to see both, the source commit, and the update provider.
The command describes the binary it runs. Use `herdr status` to check the
running server's version and protocol. A build with changes to the source
inputs reports a null commit. A source archive also reports a null commit
unless the build sets `HERDR_BUILD_COMMIT` to its known source revision.
Dotfiles builds and publishes the fork.
See [Herdr releases](../herdr-release/README.md) for commands and checks.
Windows packaging metadata and license notices are retained for release ZIPs.
