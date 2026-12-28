# ADR07: Unify Vim Keybindings Across Coding CLIs

## Context

While an agent streams a response, the user can draft the next prompt. A Vim
user often presses Esc several times to get back to Normal mode. In Claude Code
and Codex, the first press left Insert mode and a later press could stop the
running turn. Losing the rest of a response made switching editors expensive
even when the draft survived.

A shortcut has meaning only in context. For example, Claude Code uses Ctrl+O
to show a transcript. Codex uses it to copy a response. Antigravity CLI
(`agy`, abbreviated AGY) uses it to expand tool output. All three can run
under the same terminal multiplexer, Herdr.

## Decision

Manage shortcuts in each CLI's native configuration. At the chat prompt,
repeated Esc must leave a running turn alone. Keep a deliberate way to stop
the turn and a way to recover a draft. Align navigation and inspection keys
where the CLI exposes separate actions. Preserve access to displaced features.

The [quick reference](../aicli/README.md) covers daily use. This record
explains how to reproduce the behavior and evaluate a change.

| Intent | Preferred key | Scope |
| --- | --- | --- |
| Leave Insert | Esc | Safe to repeat during generation |
| Interrupt | Ctrl+C | Once from Normal with an empty prompt |
| Back | Ctrl+O | Menus that expose a cancel action |
| Inspect | Ctrl+T | Transcript or tool details |
| Edit externally | Ctrl+G | Open the configured editor |

## How a Key Reaches the Agent

```text
Physical key → terminal encoder → Herdr client → pane PTY → CLI
                                  Herdr send-keys ↗         │
                                          active dialog, Vim editor
                                          or running turn handler
```

A pseudo-terminal (PTY) carries bytes. A terminal can encode Ctrl+[ and Esc
identically. Herdr can consume a shortcut before the application sees it.
The CLI then decides which component handles the event. The diagram shows
possible handlers. Their precedence varies across clients. A successful
`send-keys` call proves delivery to the pane. Only a change in application
state proves the intended handler ran. Repeat a surprising result with a
physical keyboard to check the terminal and Herdr client as well.

### Defaults Before Sync

| Key | Claude Code | Codex | AGY |
| --- | --- | --- | --- |
| Esc during a turn in Normal | Interrupt | Interrupt | Interrupt |
| Ctrl+O | Transcript | Copy response | Tool details |
| Ctrl+T | Checklist | Transcript | No trajectory binding |

These defaults describe the versions below. Inspect current defaults before
changing the mappings. A saved configuration or an on-screen hint alone
cannot establish a default.

### Claude Code

[Claude's config module](../claude/config.ts) enables Vim in
`claude/config.ts::dotfileState` and defines shortcuts in
`claude/config.ts::keybindings`. During sync,
`claude/config.ts::mergeKeybindings` updates the last matching context in the
profile's `keybindings.json` and preserves unrelated shortcuts. A null binding
for Escape in the Chat context removes the chat cancellation shortcut. Vim still
receives Esc.

The Global context releases Ctrl+O and moves the transcript to Ctrl+T.
Ctrl+X followed by T toggles the checklist of work in this session. The
`/tasks` view lists background work. Alt+T already controls thinking in
supported models. The [keybindings reference](https://code.claude.com/docs/en/keybindings)
lists separate actions for Help, Select, and other contexts. Help accepted
Ctrl+O. The model picker and slash suggestions still needed Esc. The
Autocomplete mapping applies only where Claude dispatches its dismissal
action. The DiffDialog mapping targets Claude's older diff viewer. Do not
assume the built-in diff plugin uses it.

Sync treats `esc` and `escape` as one owned key and recognizes `control`
as an alias for `ctrl`. Dry runs report which keys change in each context.
Both JSON managers [resolve linked key files](../aicli/keybindings.ts)
before replacing the target. A shared target, dangling link or malformed binding stops
the sync before that client writes its settings.

### Codex

[Codex's config module](../codex/config.ts) enables Vim in
`codex/config.ts::dotfileConfig`. Its `tui.keymap` table sets
`chat.interrupt_turn` and `global.copy` to empty arrays. Codex still handles
Ctrl+C separately and offers the command `/copy`. The list action `list.cancel`
accepts both Esc and Ctrl+O. Codex already uses Ctrl+T to open and close the
transcript. If another global, list or approval action uses Ctrl+O,
`codex/config.ts::checkListCancel` reports the conflict before writing. Choose a
different personal shortcut and retry.

The [upstream keymap definitions and tests](https://github.com/openai/codex/blob/966b4b198f0ab6743ef3b98460abec5cd198d910/codex-rs/tui/src/keymap.rs)
explain binding conflicts and empty arrays. The [bottom pane](https://github.com/openai/codex/blob/966b4b198f0ab6743ef3b98460abec5cd198d910/codex-rs/tui/src/bottom_pane/mod.rs)
checks whether a popup or Vim editing command owns Esc. These links pin a
source snapshot. Verify behavior against the installed executable.

### Antigravity CLI

Google [protects the navigation
action](https://antigravity.google/docs/settings/?tab=cli) `cli.escape` from
being disabled. The [AGY config module](../gemini/config.ts) enables Vim in
`gemini/config.ts::settings` and binds `cli.escape` only to Ctrl+O in
`gemini/config.ts::keybindings`.
[Vim](https://antigravity.google/docs/cli/vim-editor-mode/) handles Esc. AGY
still interrupts on Ctrl+C in Normal. Outside a menu, Ctrl+O can also interrupt
a running turn.

On 2026-12-28 we compared both bindings in AGY 1.6.4 using the same plan
artifact. With Ctrl+O and Ctrl+C bound, the model picker, artifact picker
and detail viewer all advertised Ctrl+C. With Ctrl+O alone, all three
advertised Ctrl+O and it worked. In both runs, the first Ctrl+C left the
idle viewer open and a second quick press quit AGY. Changing the hint
helps prevent accidental exits. It leaves the quit shortcut intact.

Ctrl+T now triggers `view.toggle_trajectory`. The tool hint still advertised
Ctrl+O. We verified expansion by reading the output of a harmless command. The
action `cli.cycle_mode` retains Shift+Tab. With stock and managed bindings, AGY
ignored it in Insert. The [footer function](../gemini/statusline.ts)
`gemini/statusline.ts::modeBadge` shows `esc shift+tab` in Insert. The Vim
editing mode and the execution mode are separate. See
[ADR05](05-ansi-colors-statusline.md).

## Live Results on Userbox

On 2026-12-27 we started fresh sessions in Herdr 0.9.14 and sent logical keys.
The table records observations with the managed settings. A test of one
picker does not cover every dialog.

| Test | Claude Code 2.1.358 | Codex 0.180.0 | AGY 1.6.4 |
| --- | --- | --- | --- |
| Five Esc presses with a draft | Continued, draft visible | Continued, draft visible | Continued, draft visible |
| Ctrl+C in Normal with a draft | Stopped, draft visible | Stashed, next press stopped, Up restored | Stopped, draft visible |
| Ctrl+C in Insert, empty prompt | Stopped | Untested in isolation | Entered Normal, next press stopped |
| Close model picker | Esc | Ctrl+O | Ctrl+O |
| Ctrl+O during generation in Normal | Continued | Continued | Interrupted |
| Ctrl+T twice | Transcript opened and closed | Transcript opened and closed | Command output expanded and collapsed |
| Ctrl+G | Neovim opened | Neovim opened | Neovim opened |

We saw `/copy` in Claude and Codex completion lists. Clipboard contents,
checklist visibility with live tasks, physical keyboard input and permission
dialogs were outside this run. A configured key is weaker evidence than
observing its effect.

## Reproducing the Tests

### Check Configuration First

Run from the dotfiles root. Record the current commit, operating system,
terminal, Herdr version, CLI versions and any profile override.

```sh
git rev-parse HEAD
herdr --version
claude --version
codex --version
agy --version
just claude config --dry-run
just codex --dry-run
just gemini --dry-run
bun test claude/config.test.ts codex/config.test.ts gemini/config.test.ts
just test-statusline
bun check
```

Inspect the dry runs before applying settings. The managers also own
permissions and other preferences. Use a disposable profile for experiments.
For a normal workstation rollout run `just sync`, then check for drift.

```sh
just claude config --check
just codex --check
just gemini --check
just health
```

The [Claude](../claude/config.test.ts), [Codex](../codex/config.test.ts)
and [AGY](../gemini/config.test.ts) suites check what sync writes, including
preservation of personal settings. The [badge tests](../gemini/statusline.test.ts)
check the hint. Neither suite sends keys to an agent. See
[ADR06](06-ci-check-selection.md) for CI selection.

### Start a Disposable Herdr Pane

Use a new pane inside an existing Herdr session. Check the installed command
syntax with `herdr --help`, `herdr pane` and `herdr agent`. Run this example
in a disposable Bash subshell from the workspace where the agent should start. Stop if the
environment check fails. Pick a unique name and one supported agent kind
per run. Keep the returned ID for cleanup.

```bash
test "${HERDR_ENV:-}" = 1 || exit 1
herdr pane current --current
kind=codex  # or claude or agy
name="keys-$kind-$$"
pane=$(herdr pane split --current --direction down --cwd "$PWD" --no-focus |
  jq -er '.result.pane.pane_id') || exit 1
herdr agent start "$name" --kind "$kind" --pane "$pane"
herdr pane read "$pane" --source visible
```

If startup times out, inspect `herdr pane get "$pane"` and the visible
screen before retrying. A ready Codex prompt sometimes appeared after a
timeout. Verify the agent identity with `herdr agent get "$pane"`. If a
dialog requests approval, stop and inspect it. Do not send keys blindly.

### Separate Editing from Interruption

This test consumes model quota. Use an empty Insert prompt. After submitting,
wait for visible numbered items and confirm the response is still streaming.

```bash
herdr agent prompt "$pane" 'No tools. List 100 flowers with one sentence each.'
herdr pane read "$pane" --source visible
```

Type a draft without submitting it. Read before and after sending Esc.
Use raw pane text only for the unsubmitted draft.

```bash
herdr pane send-text "$pane" 'draft sample'
herdr pane read "$pane" --source visible
herdr agent send-keys "$pane" esc esc esc esc esc
herdr pane read "$pane" --source visible
sleep 1
herdr pane read "$pane" --source visible
```

Look for Normal mode, the same draft, and a higher item number after Esc.
An unchanged spinner is inconclusive. If the answer completed too soon,
repeat with a longer response. Send Ctrl+C once and inspect before deciding
whether another press is needed. A second press while idle can exit the CLI.

```bash
herdr agent send-keys "$pane" ctrl+c
herdr pane read "$pane" --source visible
```

Repeat with an empty prompt in each Vim mode. Test Ctrl+O during a separate
turn. In Codex use Up to recall a stashed draft. Check idle double Esc
separately because it can open history.

### Test Menus and Tools

Start each check from a known state. Use the same `agent send-keys` command
with one of `ctrl+o`, `ctrl+t`, `ctrl+g`, or `shift+tab` per observation.

1. Submit `/model`. Dismiss without selecting and verify the model stayed
   the same. Check Help, slash suggestions and history separately.
2. Ask for only `pwd` in a trusted directory. Toggle details twice. Verify
   output becomes visible and then collapses, or the transcript opens and
   closes. Inspect permission dialogs without granting extra permissions.
3. Open the external editor and quit without saving. Check that the agent
   prompt returns. Verify `/copy` with disposable text on a test clipboard.
4. In AGY compare Shift+Tab before and after Esc. Check the execution mode
   and footer together. Cycle back to the starting mode.
5. In a disposable AGY conversation with a plan artifact, try Ctrl+R in
   Insert and again after Esc. In 1.6.4 only Normal opened the picker.
   Compare with `/artifact`. Press Enter on **open** to view the artifact.
   Check the footer at each level. Ctrl+O should return to the picker,
   then the prompt. Leave approval and rejection untouched.
6. Restart and repeat after a second sync. Record the version, starting
   state, keys, observation and result as verified, unsupported, failed or
   untested. Include evidence for each exception.

Exit the test CLI normally. Confirm the pane is back at its shell and still
belongs to the test before running `herdr pane close "$pane"`. Keep logs
free of account names, private prompts and credentials.

## Adding a Client or Investigating a Regression

1. Record the installed version and compare with the pin in
   [ADR03](03-mise-binary-versions.md). Reproduce with stock bindings in
   an isolated profile, then with only the proposed change.
2. Map editor, menu and active-turn actions separately. Identify protected
   actions and displaced commands. Reject a binding if repeated Esc stops
   a turn. Document which lesser differences the CLI forces.
3. If only the managed profile fails, check the target path, key spelling,
   duplicate contexts and sync output. If both profiles fail, compare a
   direct terminal with Herdr and a physical key with a logical event.
   Check release notes and compare versions before blaming an upgrade.
4. Extend the provider's Bun config manager. Validate before writing,
   preserve unrelated keys, test drift, malformed input and repeat sync,
   and connect the manager to [sync](../justfile) and
   [health](../linux/zsh/health.ts).
5. Run the matrix against a fresh session. Update the quick reference
   and record the tested versions and evidence here. Change the underlying
   decision in a successor ADR if the priorities change.

## Considered Options

A terminal or Herdr remap applies before the CLI sees the key. It cannot
reliably distinguish a menu from a running turn. Maintaining CLI forks would
add release work and would require source access. A separate frontend such
as [T3 Code](https://t3.codes/docs/providers-antigravity) can issue a stop
request independently of its editor, but would replace the native prompt
and require separate testing of Vim behavior.

## Consequences

A provider upgrade can change runtime behavior while every configuration
test passes. Retest the affected rows after upgrades. Keep explicit
exceptions visible in the quick reference so a user knows when Ctrl+O
could stop work. New providers can adopt the conventions incrementally.

## Status

Accepted
