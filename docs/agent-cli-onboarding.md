# Agent CLI Onboarding

Use this checklist for a new Linux or WSL workstation running the
[Quick Setup](../README.md#quick-setup). Run it in the target user's
login shell, either at the workstation or through its approved SSH route.

## Install and Check the CLIs

`just sync` installs or checks the three CLIs and applies their portable
settings before configuring integrations. A healthy installation stays
in place. Use the repair recipe for an installation problem and the
vendor update path when you intend to upgrade.

| CLI | Executable Check | Repair | Update |
| --- | --- | --- | --- |
| Codex | `codex --version` and `bash codex/native.sh --check` | `just codex-install` | Rerun the [standalone installer](https://learn.chatgpt.com/docs/codex/cli). |
| Claude Code | `claude --version` and `just claude-health` | `just claude-install` | [`claude update`](https://code.claude.com/docs/en/setup#update-manually). |
| Cursor CLI | `just cursor-health` checks and prints the path to a working Cursor executable. | `just cursor-install` | Run `update` with the [validated executable](https://cursor.com/docs/cli/installation). |

Run the executable checks from a new login, including over SSH if that
is the normal entry point. In Zsh, `whence -p codex claude` shows the
external commands behind any wrappers. Codex's native check also verifies
its companion executables. Claude's native check verifies the selected
command resolves to the managed native installation. The Cursor check
accepts either CLI name and uses an isolated home for its version probe.
Run `cursor_cli=$(just cursor-health)` to save the validated executable
path for the Cursor commands below. If the check fails, repair the
installation before proceeding.

`just health` also checks portable configuration and other workstation
dependencies. For a disposable guest, use the
[disabled MCP definitions](../mcp/README.md#pinned-definitions-for-a-disposable-vm)
before running unmodified health. Review
[Herdr integration validation](../herdr-cfg/README.md#harness-integrations)
separately from CLI installation and sign-in.

## Portable Settings

- [Codex](../codex/README.md) manages shared CLI defaults. The target
  user owns project trust and the approval of any hooks Codex presents.
- [Claude Code](../claude/README.md#portable-preferences-and-onboarding)
  manages `editorMode`, `showExpandedTodos`, and
  `hasCompletedOnboarding` in its user state. An earlier Homebox check
  verified the marker with Claude Code 2.1.310. Sign-in, project trust,
  and any theme prompt still belong to the target user.
- [Cursor CLI](../cursor/README.md) merges portable settings into its
  local CLI configuration and preserves the local authentication state.

## Verifications That Need a Signed-In Homebox Session

Run these from a terminal on Homebox, or an approved SSH connection
with a terminal allocated. Complete login on the target account. Keep
credential files, browser URLs, and one-time codes out of the evidence.

1. **Codex.** Use `codex login` or the documented
   [device flow](https://learn.chatgpt.com/docs/auth#login-on-headless-devices)
   if the SSH browser callback is unavailable. Check `codex login status`.
   Open a trusted checkout, review the “Hooks need review” prompt if it
   appears, and confirm a fresh session answers a read-only prompt.
2. **Claude Code.** Open `claude` in a trusted checkout. Complete
   [sign-in](https://code.claude.com/docs/en/authentication), review
   project trust, and choose a terminal theme if prompted. Verify that
   the managed editor and todo preferences are in effect and confirm a
   fresh session answers a read-only prompt.
3. **Cursor.** Use the CLI's
   [browser sign-in](https://cursor.com/docs/cli/reference/authentication).
   Run `"$cursor_cli" login` after saving the validated path as described
   above. From SSH, `NO_OPEN_BROWSER=1 "$cursor_cli" login` prints a URL
   the operator can open in a browser. Check `"$cursor_cli" status`,
   review any workspace prompts, and use the same executable to verify
   that a fresh session answers a read-only prompt.

Record the checkout SHA, executable versions, and pass or fail for each
step. Keep account details from status commands local. Executable checks
and portable settings tests can run without an account. A signed-in
launch verifies account access and first-run prompts. The earlier Claude
Homebox check covers only the state fields and a separate user login.
The complete three-CLI pass is tracked in
[dotfiles #74](https://github.com/Unique-Divine/dotfiles/issues/74).
