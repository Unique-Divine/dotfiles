# Antigravity CLI

Google ships Antigravity CLI as `agy`. The directory name `gemini` follows
Google's settings directory. This config leaves the older Gemini CLI alone.

## Setup

Run `just sync` to install the mise pin and apply settings, then `agy login`
on a new machine. Open a fresh `agy` session. The mise environment disables
self-updates so the binary stays at the locked version.

| Command | Purpose |
| --- | --- |
| `just mise-install` | Restore the pinned executable |
| `just gemini --dry-run` | List changed keys without their values |
| `just gemini --run` | Apply the managed settings |
| `just gemini --check` | Exit 1 if settings differ |
| `just health` | Check mise, CLI startup and configuration |
| `just test-statusline` | Exercise the shared renderer and all clients |

## Settings Ownership

**Use this profile only in trusted workspaces.** On every machine that runs
`just sync`, AGY can edit files and run host commands outside the workspace
without asking. Explicit ask and deny rules and administrator restrictions
still apply.

Leave AGY in `auto` (shown as `yolo mode`) and type `/plan` in the session
when you want a plan. This workflow keeps the host permissions available
while planning. To change execution modes, press Esc then Shift+Tab.

Sync sets `agentMode` to `auto`, `toolPermission` and `artifactReviewPolicy`
to `always-proceed`, and `enableTerminalSandbox` to `false`. To change the
persistent policy, edit [config.ts](config.ts) and run sync again.

Sync also manages [shortcuts](../aicli/README.md) in the adjacent
`keybindings.json`. The settings file is `~/.gemini/antigravity-cli/settings.json`.
Sync owns the keys listed in `settings`, including the entire `statusLine`
command. It preserves
model and effort choices, trusted workspaces, permission lists and other local
preferences. If the file is malformed, repair it before retrying. After moving
Bun or the checkout, run `just gemini --run` to refresh both absolute paths.

## Prompt and Status Line

Vim starts in Insert mode and Enter submits. Escape returns to Normal mode.
Inline rendering keeps conversation history in terminal scrollback. AGY sends
session JSON to Bun on stdin and reads ANSI text from stdout.

```text
入れる  ~/boku  󰚩 Gemini Carbon (m)  󰧑 14%  ⏵⏵ yolo mode (esc shift+tab)
```

The model uses terminal yellow, and the trailing segment replaces the Git
branch with the active `Shift+Tab` execution mode, labeling `auto` as
`yolo mode`. AGY sometimes sends the effort in the display name before sending
a separate value. Both render the same short label.

See Google's [settings](https://antigravity.google/docs/settings/?tab=cli),
[execution modes](https://antigravity.google/docs/cli/modes/),
[Vim editor](https://antigravity.google/docs/cli/vim-editor-mode/) and
[status line payload](https://antigravity.google/docs/cli/statusline/).
