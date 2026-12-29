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
| `just herdr-integrations` | Install the [Herdr session hook](../herdr-cfg/README.md#harness-integrations) |
| `just health` | Check mise, CLI startup and configuration |
| `just test-statusline` | Exercise the shared renderer and all clients |

## Permissions and Planning

**Use this profile only in trusted workspaces.** AGY can edit files and run host
commands outside the workspace without asking. No sandbox or reviewer checks a
command first. Explicit ask and deny rules and administrator restrictions still
apply, so use `/permissions` to add a rule for any command that should stop.

### Why the Settings Are Like This

Agent chats start in `~/boku`, but the work spans sibling repos such as
`~/ud-web` and network tools such as `gh`. AGY's terminal sandbox confines
commands to the workspace and restricts network access. With the sandbox on,
ordinary research keeps leaving it, and AGY spams you with permission questions,
even while it is only planning.

These four settings work together to prevent that. They give AGY the same access
as Codex with `approval_policy = "never"` and
`sandbox_mode = "danger-full-access"`.

| Setting | Value | Reason |
| --- | --- | --- |
| `agentMode` | `auto` | Applies edits without a diff prompt. The status line shows it as `yolo mode`. |
| `toolPermission` | `always-proceed` | Runs commands, web requests, and MCP tools without asking. |
| `enableTerminalSandbox` | `false` | Lets commands reach sibling repos, the home directory, and the network. |
| `artifactReviewPolicy` | `always-proceed` | Lets AGY write documents without stopping for review of each one. |

Keep all four. Mode `auto` turns on the sandbox by default and sends commands
that leave it to a reviewer, which can still ask you. Setting `always-proceed`
overrides that review. If the sandbox stays on, commands can still fail when
they need files or network access outside it.

### How to Plan in AGY

1. Stay in `yolo mode`.
2. Start the request with the slash command `/plan`:

   ```text
   /plan Group the open Dependabot PRs into one release branch
   ```

3. Let AGY research. It can read other repos and run commands without asking.
4. Open the plan with `/artifact`. AGY waits for your approval before it changes
   code. Approve the plan, or reply with changes.

Planning then works as it does in Claude Code and Codex: the plan is the one
place where AGY stops for you.

Use `/plan` instead of pressing Shift+Tab to reach `plan mode`. Both give AGY the
same planning instruction. Shift+Tab also leaves `yolo mode` and applies the
instruction to every prompt until you switch back, while `/plan` applies it to
one request.

## How Dotfiles Controls the Settings

The [config module](config.ts) is the source for these settings. Its `settings`
object lists every key that dotfiles manages. Command `just sync`, or
`just gemini --run` for AGY alone, writes those keys into
`~/.gemini/antigravity-cli/settings.json`.

The settings file is generated in place, not symlinked, because AGY also saves
local choices there. Sync replaces only the managed keys, including the entire
`statusLine` command. It keeps model and effort choices, trusted workspaces,
permission rules, and other local preferences.

1. To change a managed setting on every machine, edit `config.ts` and sync.
   A change made in `/config` lasts only until the next sync.
2. To see which managed keys differ, run `just gemini --dry-run`.
3. To apply a change to AGY, sync and then start a fresh session.

Setting `allowNonWorkspaceAccess` controls AGY's file tools outside the
workspace. Dotfiles doesn't manage it, so check it in `/config` on each machine.

Sync also manages [shortcuts](../aicli/README.md) in the adjacent
`keybindings.json`. If either file is malformed, repair it before retrying.
After moving Bun or the checkout, run `just gemini --run` to refresh both
absolute paths.

## Prompt and Status Line

Vim starts in Insert mode and Enter submits. Escape returns to Normal mode.
Inline rendering keeps conversation history in terminal scrollback. AGY sends
session JSON to Bun on stdin and reads ANSI text from stdout.

```text
入れる   ~/boku  󰚩 Gemini Carbon (m)  󰧑 14% (512K)  ⏵⏵ yolo mode (esc shift+tab)
```

The path prefers the project directory over the current directory.
The model uses terminal yellow, and the trailing segment replaces the Git
branch with the active `Shift+Tab` execution mode, labeling `auto` as
`yolo mode`. AGY sometimes sends the effort in the display name before sending
a separate value. Both render the same short label.

See Google's [settings](https://antigravity.google/docs/settings/?tab=cli),
[execution modes](https://antigravity.google/docs/cli/modes/),
[Vim editor](https://antigravity.google/docs/cli/vim-editor-mode/) and
[status line payload](https://antigravity.google/docs/cli/statusline/).
