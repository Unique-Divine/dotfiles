# Codex Config

`config.ts` maintains portable defaults for the Codex CLI. It writes the
runtime file at `$HOME/.codex/config.toml` while preserving local state.

## Managed settings

`config.ts` manages the approval policy, sandbox mode, TUI preferences and
the reserved `codex-footer` server. Model and reasoning effort defaults apply
only when those preferences are missing. Project trust, onboarding state,
credentials and other MCP servers remain local. See the
[MCP sync rules](../mcp/README.md) for how servers reach Claude and Cursor.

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

Run `just sync` from this checkout and reopen Codex. Sync registers
`python3 -u` with the absolute path to [statusline.py](statusline.py) and
selects **Dotfiles footer**. Python 3 runs the provider with only the standard
library. Use a Nerd Font for the icons.

After moving the checkout, run sync again to repair the path. Choosing the
built-in provider in `/statusline` lasts until the next config sync.
Claude and Cursor skip this server.

The footer reads the displayed thread's directory, model, reasoning effort
and context usage. It shows 0% before the first token report, yellow at 50%
and red at 72%. Git runs in that directory with a short timeout. Codex
continues to draw the Vim indicator below the footer. The colors follow the
terminal theme instead of the Codex theme. See
[ADR 05](../adr/05-ansi-colors-statusline.md) for the reasons.
