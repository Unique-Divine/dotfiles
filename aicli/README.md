# Vim Shortcuts in Coding CLIs

See [ADR07](../adr/07-unified-ai-cli-keybindings.md) for the decision and live test procedure.

Run `just sync` and start fresh sessions. The config checks in `just health`
cover keybindings. These shortcuts apply at the prompt during generation.
Dialogs and idle prompts can handle keys differently.

| Action | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Leave Insert without interrupting | Esc | Esc | Esc |
| Stop from Normal with an empty prompt | Ctrl+C | Ctrl+C | Ctrl+C |
| Dismiss the model picker | Esc | Ctrl+O or Esc | Ctrl+O |
| Toggle transcript or tool details | Ctrl+T | Ctrl+T | Ctrl+T |
| Open external editor | Ctrl+G | Ctrl+G | Ctrl+G |

- Claude accepts Ctrl+O in Help. Use Esc in the model picker and for slash
  suggestions. Ctrl+X then T toggles the task checklist.
- Codex keeps `/copy`. With a pending draft, Ctrl+C stashes it first.
  Press Ctrl+C again to interrupt, then Up to recall the draft.
- AGY 1.6.4 consumes Ctrl+C in Insert to enter Normal. Press it again to
  interrupt. Ctrl+O also interrupts from Normal because AGY shares the
  Back and Stop action. Use Ctrl+T for tool details even when AGY says
  Ctrl+O. To cycle execution modes, press Esc then Shift+Tab.
- In AGY, open artifacts with Ctrl+R in Normal or `/artifact`. Press Ctrl+O
  once to leave the viewer and again to close the picker. Two quick Ctrl+C
  presses in the idle viewer quit AGY.
