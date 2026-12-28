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

## Permissions and Planning

**Use this profile only in trusted workspaces.** On every machine that runs
`just sync`, AGY can edit files and run host commands outside the workspace
without asking. Explicit ask and deny rules and administrator restrictions
still apply.

### How to Plan

Leave AGY in `auto`, which the status line shows as `yolo mode`, and start the
request with the slash command `/plan`:

```text
/plan Group the open Dependabot PRs into one release branch
```

AGY researches the task, writes a plan, and waits for approval before it
changes code. Open the plan with `/artifact`, then approve it or reply with
changes. This matches planning in Claude Code and Codex: research runs without
permission questions, and the plan is the point where AGY stops.

Don't press Shift+Tab to plan. Execution mode `plan` adds the same `/plan`
instruction to each prompt, but it also leaves `auto`. With the earlier
sandboxed settings, planning in that mode produced repeated permission
questions. Type `/plan` for each request that needs a plan instead.

### Why These Settings Go Together

Agent chats start in `~/boku` but work across sibling repos such as `~/ud-web`,
and they use network tools such as `gh`. The profile gives AGY the same access
as Codex with `approval_policy = "never"` and
`sandbox_mode = "danger-full-access"`.

| Setting | Value | Reason |
| --- | --- | --- |
| `agentMode` | `auto` | Start in the mode that applies edits without a diff prompt |
| `toolPermission` | `always-proceed` | Run commands, web requests, and MCP tools without asking, in every execution mode |
| `enableTerminalSandbox` | `false` | Let commands reach sibling repos, the home directory, and the network |
| `artifactReviewPolicy` | `always-proceed` | Don't stop for review of every document AGY writes; `/plan` still asks for approval |

Change them as a set. Each partial version brings back a problem:

- **`auto` alone** turns on the terminal sandbox. A reviewer checks commands
  that need to leave it and can still stop to ask.
- **`proceed-in-sandbox` with the sandbox on** was an earlier version of this
  profile
  ([Unique-Divine/dotfiles#389](https://github.com/Unique-Divine/dotfiles/pull/389)).
  It asked about `gh` and about commands in repos outside `~/boku`.
  The sandbox also blocked `just gemini --run` from writing AGY's own settings.
- **`always-proceed` with the sandbox on** removes the questions, but sandboxed
  commands can still fail on files and network access outside the sandbox.

The tradeoff is that no sandbox or reviewer checks a command before it reaches
the host. Add ask or deny rules with `/permissions` for commands that should
still stop.

On December 28, 2026, AGY 1.6.4 used these settings to plan and merge a
dependency update in `~/ud-web` from a `~/boku` chat. Its `git` and `gh`
commands ran without the sandbox, and it still waited for approval of the plan.
Shift+Tab `plan` mode was not retested with these settings.

## Settings Ownership

To change the persistent policy, edit [config.ts](config.ts) and run sync again.
Sync leaves `allowNonWorkspaceAccess` alone, so AGY's file tools can treat
paths outside the workspace differently on each machine. Check it in `/config`.

Sync also manages [shortcuts](../aicli/README.md) in the adjacent
`keybindings.json`. The settings file is `~/.gemini/antigravity-cli/settings.json`.
Sync owns the keys listed in `settings`, including the entire `statusLine`
command. It preserves model and effort choices, trusted workspaces, permission
lists and other local preferences. If the file is malformed, repair it before
retrying. After moving Bun or the checkout, run `just gemini --run` to refresh
both absolute paths.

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
