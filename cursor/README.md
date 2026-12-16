# Cursor CLI Config

File `mcp.ts` writes the MCP servers from `$HOME/.codex/config.toml` to
`$HOME/.cursor/mcp.json`. See [`mcp/README.md`](../mcp/README.md).

File `cli-config.ts` is the source of truth for portable Cursor CLI
preferences. Command `just sync` merges those values into
`$HOME/.cursor/cli-config.json`. Command `just health` runs `--check` and
fails if the runtime file would change.

## Installation

`just sync` uses `just cursor-install` to install the CLI when neither
`agent` nor `cursor-agent` runs on PATH. The installer refuses to replace
unexpected files or links at either of the vendor's command paths.
In a fresh local or SSH login, run `just cursor-health` to verify the
executable without modifying your Cursor configuration or signing in.
The check prints the validated path. Use that executable for login and
updates if another program named `agent` appears earlier on PATH.
Make sure `$HOME/.local/bin` is on PATH.

Use `agent update` for an explicit upgrade and `agent login` to sign in
on the workstation that will run sessions.
[Cursor CLI Installation](https://cursor.com/docs/cli/installation)

## Docs

- [Cursor CLI configuration](https://cursor.com/docs/cli/reference/configuration.md)
- [Cursor CLI terminal setup](https://cursor.com/docs/cli/reference/terminal-setup.md)
- [Cursor CLI slash commands](https://cursor.com/docs/cli/reference/slash-commands.md)

## Model

Object `dotfileConfig` in file `cli-config.ts` owns `permissions`, `editor`,
`approvalMode`, `sandbox`, `network`, and `attribution`. Field
`editor.vimMode` is `true`. Both attribution flags are `false`.

Cursor still appends `Co-authored-by: Cursor <cursoragent@cursor.com>` on
`git commit` from the CLI agent. File `cursor/hooks/commit-msg` deletes that
line. `just sync` links the hooks directory to `$HOME/.config/git/hooks` and
`linux/bash/gitconfig.ini` sets `core.hooksPath` there.

A repo that sets its own `core.hooksPath`, including Husky, skips this hook.
Copy the strip into that repo's `commit-msg` if you need it there.

The runtime file can also hold Cursor-managed fields such as `authInfo`,
`privacyCache`, `serverConfigCache`, `model`, `selectedModel`,
`modelParameters`, and prompt or cache counters. The merge keeps those
values and does not copy them into `dotfileConfig`.

Do not symlink the runtime JSON. It holds tokens. For the same reason, drift
reports list changed key paths, such as `~ editor.vimMode`, and never values.
`--print` writes the full generated file, tokens included.

## Usage

`just sync` runs `bun run cursor/cli-config.ts --run`. `just health` runs
`--check`. The script compares generated JSON with the current runtime file
and writes only when the content differs.

Show help:

```bash
bun run cursor/cli-config.ts
```

Preview changes:

```bash
bun run cursor/cli-config.ts --dry-run
```

Apply changes:

```bash
bun run cursor/cli-config.ts --run
```

Check for drift without writing:

```bash
bun run cursor/cli-config.ts --check
```

Print the generated runtime config:

```bash
bun run cursor/cli-config.ts --print
```
