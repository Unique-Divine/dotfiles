# Codex Config

`config.ts` maintains portable defaults for the Codex CLI. It writes the
runtime file at `$HOME/.codex/config.toml` while preserving local state.

Its `mcp_servers` table is the MCP source for every tool. `config.ts` never
changes it; `just sync` exports it to Claude Code and sets the launch
commands of the pinned Jiyuu servers. See [`mcp/README.md`](../mcp/README.md).

## Managed settings

The TypeScript `dotfileConfig` object owns general preferences: personality,
model, reasoning effort, approval policy, sandbox mode, and
`tui.vim_mode_default`. Edit that object to change the backed-up defaults.

Project-specific trust, TUI onboarding state, authentication, history, caches,
databases, and logs are intentionally not backed up here. MCP servers are
local data in the runtime file, not part of `dotfileConfig`.

See the [Codex config reference](https://developers.openai.com/codex/config-reference).

## Background Updates on Linux

On native Linux, `just sync` links the Codex update service and timer into the
systemd user configuration. Enable them on a host with the standalone Codex
launcher at `~/.local/bin/codex`:

```sh
systemctl --user daemon-reload
systemctl --user start codex-update.service
systemctl --user enable --now codex-update.timer
```

After the service succeeds, set the top-level option
`check_for_update_on_startup = false` in `~/.codex/config.toml`. Dotfiles sync
preserves this machine-local option. The timer checks once shortly after it
starts and then daily. Herdr restores chats independently of the update check.

Read update results with `journalctl --user -u codex-update.service`. To roll
back, disable the timer with `systemctl --user disable --now codex-update.timer`
and restore the previous startup-check option.

## Output

The runtime file holds MCP tokens. Drift reports from `--dry-run`, `--check`,
and `--run` list changed key paths, such as `~ tui.vim_mode_default`, and
never values. `--print` writes the full generated file, secrets included.

## Usage

```bash
# Show help
bun run codex/config.ts

# Preview or check drift
bun run codex/config.ts --dry-run
bun run codex/config.ts --check

# Apply portable defaults
bun run codex/config.ts --run
```

## Custom Footer

From the dotfiles checkout, register the local provider once per machine.

```sh
codex mcp add codex-footer -- python3 -u "$PWD/codex/statusline.py"
```

Start a new conversation and select **Dotfiles footer** in `/statusline`.
Choose the default provider there to restore the built-in items. The shared
MCP exporter skips `codex-footer` for Claude and Cursor.

The footer reads the displayed thread's directory, model, reasoning effort
and context usage. It shows 0% before the first token report, yellow at 50%
and red at 72%. Git runs in that directory with a short timeout. Codex
continues to draw the Vim indicator below the footer.
