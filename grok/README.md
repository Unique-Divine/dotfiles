# Grok Config

`config.ts` maintains portable defaults for the Grok CLI. It writes
`$HOME/.grok-yolo/config.toml` and `$HOME/.grok-yolo/pager.toml` while preserving local
state. `GROK_HOME` overrides the directory when it is set.

The Codex `[mcp_servers]` table remains the MCP source for every tool. This
script never writes that table. Grok loads the Cursor and Claude exports
through its default compatibility scans. See [`mcp/README.md`](../mcp/README.md).

## Managed settings

The TypeScript `dotfileConfig` object owns prompt Vim (`keys.vim = "all"`),
always-approve (`ui.yolo = true` and
`ui.permission_mode = "always-approve"`), and the status line command.
`dotfilePager` owns `terminal.alt_screen = "never"`, so Tmux and Herdr
copy mode can scroll earlier output. `/vim-mode` can only store `off` or
`nav`. The next sync puts `all` back.

Authentication, sessions, marketplace flags, the privacy acknowledgement, and
MCP servers are local data. Do not symlink either runtime file. Grok follows a
symlink on `config.toml` and would write machine state into this repo.

`statusline.sh` prints the working directory, git branch, model, and context
percent. Grok does not send the editor mode, so the line has no mode chip.
The command path is absolute. Run `just sync` after moving the checkout.

Restart Grok after a pager change. Output that was drawn on the alternate
screen is not copied into the normal scrollback.

## Output

The runtime files can hold MCP tokens if a server was added by hand. Drift
reports from `--dry-run`, `--check`, and `--run` list changed key paths, such
as `~ keys.vim`, and never values. `--print` writes the full generated files,
secrets included.

## Usage

```bash
# Show help
bun run grok/config.ts

# Preview or check drift
bun run grok/config.ts --dry-run
bun run grok/config.ts --check

# Apply portable defaults
bun run grok/config.ts --run
```

## Install

Both `grok` and `grok-yolo` run the
[Grok YOLO fork](https://github.com/Unique-Divine/grok-build). The launcher
selects `~/.grok-yolo`, honors `GROK_HOME` and disables upstream updates.
Run `grok login` for device authentication. The fork reduces approval prompts.
Use it only in workspaces you trust.

`just grok-install` reuses the pinned binary under
`~/.local/share/grok-yolo/grok` or builds it with Cargo. The first build
requires Git, rustup, a C toolchain and protoc. Linux ARM64 builds target
generic ARM64 because the fork's Neoverse V2 settings emit SVE instructions
that fail on Oryon. Change the revision and expected version together in
`native.sh` to upgrade.

The installer removes the old mise pin and its managed YOLO alias after
verifying the replacement. It leaves the stock `~/.grok` profile intact.
The health check fails when a different command takes precedence on PATH.

```bash
just grok-install
bash grok/native.sh --check
```

`just sync` runs the installer and then `grok/config.ts --run`. `just health`
runs both checks. `linux/zsh/managed-links.jsonl` links `AGENTS.md` to
`$HOME/.grok-yolo/AGENTS.md`. That file is only the unslop instruction. Grok already
loads `$HOME/.claude/CLAUDE.md`, so those rules are not copied here.

`just herdr-integrations` then runs `herdr integration install grok` when that
hook is not current. The script creates the Grok config directory first,
because Herdr refuses the install when it is missing. Herdr writes only its
own files under that directory. `just health` requires the status line
`grok: current`.
