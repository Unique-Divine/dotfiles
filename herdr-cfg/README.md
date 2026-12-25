# Herdr Configuration

`config.toml` is the managed Herdr configuration. The dotfiles link script
places it at `~/.config/herdr/config.toml`; Herdr session state and logs remain
outside this directory.

## Identify the Fork

Run `herdr build-info` to identify the installed binary and its update
provider. The dotfiles fork reports source `Unique-Divine/dotfiles`. For
older binaries, a version alone cannot establish provenance. Check the
release metadata and executable hash, or rebuild from the dotfiles checkout.
Run `herdr status` to check the version of a live server separately.

## Codex history and restore

The TypeScript defaults in `../codex/config.ts` set
`tui.alternate_screen = "never"`. Codex renders on the normal terminal screen,
so `Ctrl-b [` can scroll earlier output. Apply those defaults with
`just codex --run` from the dotfiles root. Existing Codex processes need to be
reopened for the display setting to apply.

Herdr saves recent terminal output with `experimental.pane_history = true`
and reopens recorded conversations with `session.resume_agents_on_restore = true`.
Saved screen history and conversation resume are separate features.

Codex 0.160.1 can reuse a shared daemon that retains the environment of its
first Herdr pane. Session hooks can then target the wrong pane or an old socket.
The Zsh wrapper and custom Herdr start/restore commands pass `--no-daemon`
inside Herdr. Explicit remote connections and the `codex agents` overview keep
their required daemon behavior. A new chat gets its session ID when the first
prompt starts; an untouched welcome screen has no conversation to restore.

`just sync` installs the pinned fork release. Run `just herdr-install --check`
from the dotfiles root to verify the installed binary against the release for
this platform. Run `just herdr-install-source` to build the fork in the current
checkout. Source builds require Zig 0.16.0. See
[Herdr Releases](../herdr-release/README.md) for versioned installs.

## Replace a running server

Installing the binary does not replace an already running server. The
0.8.0 client uses protocol 20; the fork uses protocol 22. A live handoff keeps
pane processes and conversations running, but disconnects the old TUI.
Run this from a separate terminal, then reopen Herdr with `herdr`:

```bash
~/.local/bin/herdr server live-handoff \
  --import-exe "$HOME/.local/bin/herdr" \
  --expected-protocol 22 --expected-version 0.9.9
```

The tab-creation and rename dialogs run in the TUI client. Reconnect with the
installed binary to apply their fixes, even when both servers use protocol 22.

Existing Codex processes retain their original daemon and display settings.
After their work finishes, exit each Codex process and resume its conversation
with `codex resume <conversation-id>`. Fresh Zsh shells already load the
wrapper; use `source "$DOTFILES/linux/zsh/aliases.sh"` in an older shell first.
Earlier output from an alternate screen cannot be recovered as host scrollback.

## Harness integrations

`just sync` installs and repairs the Herdr hooks for Codex, Claude Code,
and Cursor after applying their portable settings. All three CLIs are required;
Cursor can be available as `cursor-agent` or `agent`. A missing CLI fails setup
instead of silently skipping its integration. Install the missing CLI first.

Grok is separate. After those three hooks, `just herdr-integrations` runs
`herdr integration install grok` when `herdr integration status` does not
report `grok: current`. Herdr writes `hooks/herdr.json` and
`hooks/herdr-agent-state.sh` under `$GROK_HOME` or `~/.grok` and leaves every
other hook file alone. Resume uses `grok --resume <id>`.

Run `just herdr-integrations` to repair hooks without running the full sync.
`just health` checks CLI availability, hook versions, script syntax, hook
registration, and Codex's hook feature flag without changing configuration.
The setup respects `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, and `CURSOR_CONFIG_DIR`.
It preserves unrelated hooks and settings. Neither command restarts agents.

Codex hook enablement is managed globally and for an explicit disabled override
in the profile selected by `config.toml`. Repair enables that selected profile's
hooks while preserving other profile settings and unselected profiles. A
changed TOML file is rewritten using the same serializer as Codex settings sync;
configuration values are preserved, but comments and formatting may change.

Start a fresh harness session after repair to register its session reference
with Herdr. Existing panes can still be detected without hooks, but resuming
their conversations after a server restart needs a recorded session reference.
Harness authentication and first-launch onboarding remain machine-local.
Codex may ask once to review newly installed hooks before running them. Health
checks installation; a fresh session confirms hook delivery after onboarding.

## Apply a configuration change

Validate the managed configuration, then reload the running Herdr server:

```bash
HERDR_CONFIG_PATH="$DOTFILES/herdr-cfg/config.toml" herdr config check
herdr server reload-config
```

The configuration key `keys.detach` uses `prefix+d`, matching tmux. Bindings
`prefix+q` and `prefix+a` invoke the pane and agent picker actions in the
`unique-divine.herdr-tmux` plugin.

Press `:q` from the result list to close the agent picker (`prefix+a`),
Go to Agent (`prefix+A`), or Go To (`prefix+g`). Press Tab to leave the
search field. In the native pickers, Backspace on an already empty
search also returns to the list. Go to Agent shows the exact CLI pane ID
to the left of the harness. In both native pickers, `gg` selects the first
pane and `G` selects the last row.

Both native pickers head each workspace with its ID and name, such as
`w1=human`. With saved machines, the heading also names the machine:
`w1=human, machine=Local`. A machine with no workspace to show gets its own
`machine=googlebox` row in Go To. Panes are indented once, because Herdr has
no nesting below a workspace's tabs and their panes.

### Light and Dark Themes

Herdr uses its `terminal` theme, which draws with the terminal's own palette.
Run `omarchy theme set <name>` and Omarchy updates Ghostty, so Herdr's sidebar,
tabs, and menus change with it. No Herdr reload is needed.

- Keep `theme.name = "terminal"`. A named theme such as `nord` fixes Herdr's
  colors, so its menus stay dark in a light terminal.
- Keep `theme.auto_switch = false`. It trusts the light or dark mode that the
  terminal reports, and Ghostty 1.4.0+omarchy.2 reports light even under dark
  themes. Herdr then draws light menus in a dark terminal.
- Choosing a theme in Herdr's settings replaces `theme.name`. Set it back to
  `terminal` to follow Omarchy again.

To see what a terminal reports, run this directly in it, outside Herdr. A reply
containing `997;1n` means dark and `997;2n` means light:

```bash
printf '\e[?996n'; IFS= read -rs -t 1 -d n reply; printf '%q\n' "${reply}n"
```

## Install or Update the Plugin

The dotfiles sync installs the release pinned in `mise/mise.lock` and
registers its executable with Herdr. To refresh the plugin from the checkout
without a full sync, run these recipes from the dotfiles root.

```bash
just mise-install
just herdr-tmux-register
```

See the [prebuilt release instructions](https://github.com/Unique-Divine/dotfiles/blob/herdr-tmux/v0.3.1/herdr-tmux/README.md#prebuilt-release)
for installation without a dotfiles checkout.

Recipe `herdr-tmux-register` creates a fresh registration or refreshes an
enabled registration whose commands already use the mise release. Source,
Cargo, manually installed, GitHub, and disabled registrations need an
explicit switch. To move an enabled local registration to mise, install
the pinned release first. From a running Herdr session, check the binary
version, unlink the existing registration, and register the release.

```bash
herdr_tmux_bin="$(mise which herdr-tmux --tool github:Unique-Divine/dotfiles)" &&
  "$herdr_tmux_bin" --version &&
  herdr plugin unlink unique-divine.herdr-tmux &&
  just herdr-tmux-register
```

To return to the local build, unlink the release registration and run the
source build and link recipe from the dotfiles root.

```bash
herdr plugin unlink unique-divine.herdr-tmux
just --justfile herdr-jiyuu/justfile plugin-link
```

The source build registers as `unique-divine.herdr-jiyuu`, so follow
[Upgrade from herdr-tmux](../herdr-jiyuu/README.md#upgrade-from-herdr-tmux) to
update the key bindings.

If the release registration fails after unlinking the source, run the source
build and link recipe to restore it.

## Pane layouts and focus commands

The tmux layout bindings are available in Herdr too:

- `prefix =` unzooms the active tab and stacks its panes evenly top-to-bottom.
- `prefix _` unzooms the active tab and spreads its panes evenly left-to-right.
- `prefix q` opens a popup that lists the active tab's panes in geometric
  reading order. Press `0`–`9` without Enter to focus a pane.
- `prefix a` opens a popup that lists all live agents across the session.
  Each row shows the agent kind, colored state and icon, tab position, and
  terminal title. Workspace IDs appear when the list spans workspaces.
  Press `0` through `9` to focus one of the first ten matching idle, done, or
  blocked agents. Use arrows or `j`/`k` and Enter to focus any row.

The layout commands preserve existing pane processes and scrollback. Both
pickers support search with `/` and cancel with Escape from navigation mode.
They validate the selected pane or agent before focusing it.

## Tabs and Agent Navigation

- Press `Ctrl-b 0` through `Ctrl-b 8` to select the first nine tabs in the
  workspace. The fork uses zero-based tab labels and adjusts single-digit
  prefixes after a move or close.
- Press `Ctrl-b Shift+t` to rename the focused tab. Use `herdr tab rename`
  and `herdr tab move` for scripts that operate on tab IDs.
- Press `Ctrl-b Shift+a` for the fork's native agent-only navigator. The
  unshifted `Ctrl-b a` opens the numbered plugin picker.

### Use the Shortcuts Over SSH

From a standalone terminal, including a phone terminal, attach with
`ssh -t googlebox herdr --session googlebox`. Press Ctrl+B once, then
`a`, `A`, or `t`. From inside a local Herdr pane, press Ctrl+B twice before the
shortcut. The outer Herdr uses the first press to enter prefix mode and
passes the second press to the SSH terminal.

For native SSH attach, select the endpoint keymap to use its built-in
shortcuts, tab numbering, and custom commands, including plugin actions.

```bash
herdr --remote googlebox --session googlebox --remote-keybindings server
```

The current fork defaults to the endpoint keymap. The published 0.9.7 client
defaults to local mode, so pass `--remote-keybindings server` explicitly
with that release. The option `--remote-keybindings local` keeps the client's
built-in bindings and tab numbering. It clears custom command bindings
from both the client and the endpoint.

If `Ctrl-b a` appears to do nothing even from a standalone terminal, run these
commands on the endpoint. The action list should include
`unique-divine.herdr-tmux.focus-agent`. The numbered picker closes immediately
when the session has no agents. The native `Ctrl-b A` picker displays an empty
list in the same session.

```bash
herdr --session googlebox plugin action list
herdr --session googlebox agent list
```

With the managed herdr-tmux 0.3.0 plugin registered on the endpoint,
`Ctrl-b t` opens the tab editor.
[Tab Editor Verification](https://github.com/Unique-Divine/dotfiles/issues/226)

For local development, `--socket-path`, `--tab-id`, and `--pane-id` override
Herdr's injected environment.
