# ADR05: Use Terminal Theme Colors in Agent Status Lines

## Context

Claude Code, Codex, and Antigravity CLI each draw a status line below the
prompt. Antigravity CLI (`agy`) is Google's terminal agent for Gemini models.
All three lines come from Bun scripts in this repo and share one builder,
`aicli/statusline.ts`, which sets the order and the labels.

```text
Claude Code:  入れる   ~/boku  󰚩 Opus 5.6 (m)  󰧑 22% (400K)   ud/userbox
Antigravity:  入れる   ~/boku  󰚩 Gemini Carbon (m)  󰧑 14% (512K)  ⏵⏵ yolo mode (esc shift+tab)
Codex:         ~/boku  󰚩 GPT-6.3 Astra (m)  󰧑 38% (258K)   ud/userbox
```

Each line shows the workspace directory, the model with its reasoning effort, and
the percent of the context window in use. Claude Code and Codex end with the
Git branch. Because a custom status line hides Antigravity's built-in footer,
Antigravity ends with the active `Shift+Tab` execution mode instead. Claude Code
and Antigravity both start with a badge for the Vim mode, while Codex draws its
own Vim indicator.

Claude Code and Codex show context usage before the Git branch. Antigravity
shows it before the execution mode.

This decision began with Claude Code and Codex, before Antigravity was added.
Omarchy themes recolor the terminal, but most of these colors stayed the same
when the theme changed:

- Claude Code used exact shades from onedark, a dark editor theme. Its blue
  path had a contrast ratio of 2.3 on the cream background of Flexoki Light.
- Codex took its path, model, and branch colors from the Codex setting
  `tui.theme`, which was `catppuccin-latte`. That is a light theme, so its blue
  branch had a contrast ratio of 2.5 on the dark background of Nord.
- Only the context percentage used colors that the terminal theme controls.

The Codex colors also made its model gold, close to the orange that marks
Claude. Both agents often run side by side, so the two should look different.

## Comparison

Each panel shows both status lines in one Omarchy theme. The left column has
the colors before this decision, and the right column has the colors after it.
The second line of each pair shows a higher context percentage, so the yellow
and red warnings are visible.

![Claude Code and Codex status lines in Flexoki Light, Catppuccin Latte,
Catppuccin, and Nord. The left column keeps the same path, model, and branch
colors in every theme. In the right column those colors change with the
theme.](assets/05-statusline-colors.png)

The image is a mockup drawn from the palette values in each theme's
`colors.toml` file and the colors that the two status lines sent to the
terminal. It is not a set of terminal screenshots.

The image is older than the current layout. It shows the Codex context window
after the branch, and it does not include Antigravity. The colors are the same.

Reading down the left column shows the problem. The Claude path is the same
blue on cream, pale gray, and near-black. In the right column, each theme
supplies its own blue.

This table gives the contrast ratio against the theme's background, before and
after. Higher is easier to read. The Web Content Accessibility Guidelines
(WCAG) ask for at least 4.5 for normal text.

| Theme | Tool | Path | Model | Branch |
| --- | --- | --- | --- | --- |
| Flexoki Light | Claude Code | 2.3 to 6.4 | 3.7 to 3.2 | 2.9 to 3.6 |
| Flexoki Light | Codex | 3.3 to 3.0 | 2.5 to 2.8 | 4.8 to 3.6 |
| Catppuccin Latte | Claude Code | 2.1 to 4.3 | 3.4 to 3.7 | 2.6 to 2.3 |
| Catppuccin Latte | Codex | 3.0 to 3.0 | 2.3 to 3.3 | 4.3 to 2.3 |
| Catppuccin | Claude Code | 6.9 to 7.8 | 4.3 to 9.5 | 5.6 to 10.7 |
| Catppuccin | Codex | 4.9 to 11.0 | 6.3 to 11.0 | 3.3 to 10.7 |
| Nord | Claude Code | 5.3 to 4.6 | 3.3 to 5.0 | 4.2 to 4.4 |
| Nord | Codex | 3.7 to 6.1 | 4.8 to 6.2 | 2.5 to 4.4 |

The dark themes gain the most. The light themes are mixed: the Claude path is
much easier to read, and the branch in Catppuccin Latte is fainter.

## How Terminal Colors Work

A program colors text by printing an escape code before it. The code can name a
color in three ways, and only the first follows the theme.

| Kind | Example code | Who picks the shade |
| --- | --- | --- |
| ANSI colors, numbers 0 to 15 | `\033[36m` for cyan | The terminal theme |
| Palette colors, numbers 16 to 255 | `\033[38;5;166m` for an orange | A standard table, the same in every theme here |
| Direct color | `\033[38;2;208;119;43m` for `#d0772b` | The program |

The 16 ANSI colors are black, red, green, yellow, blue, magenta, cyan, and
white, plus a bright version of each. A program that asks for cyan gets
`#3AA99F` in Flexoki Light and `#88c0d0` in Nord. The program does not need to
know which theme is active.

A terminal can redefine numbers 16 to 255 as well, but the Omarchy terminal
themes set only 0 to 15. The rest keep their standard values.

There is no ANSI orange. The 256 colors include several oranges, but they are
all in the fixed range.

## Decision

Use the 16 ANSI colors for status line text, so the terminal theme picks every
shade. When a part needs a color that ANSI does not have, read it from the
active Omarchy theme file and fall back to a fixed 256-color value.

| Part | Claude Code | Antigravity | Codex |
| --- | --- | --- | --- |
| Vim badge | Green for NORMAL, blue for INSERT, magenta for other modes | Same as Claude Code | Drawn by Codex |
| Path | Blue | Blue | Green |
| Model and effort | The theme's `orange` | Yellow | Cyan |
| Context window | Cyan, yellow, or red | Cyan, yellow, or red | Cyan, yellow, or red |
| Trailing segment | Branch in magenta | Mode in yellow, cyan, magenta, or green, plus dimmed `(esc shift+tab)` in Insert or `(shift+tab)` otherwise | Branch in magenta |

The Vim badge uses reverse video, which swaps the text and background colors.
The label takes the terminal's own background color, so it suits light and dark
themes without a second color setting.

## Why Each Model Has Its Own Color

Orange identifies Claude at a glance, yellow identifies Antigravity, and cyan
identifies Codex. All three use the same robot icon and layout, so the model
color is the quickest way to tell which agent a pane is running.

Omarchy themes can define an `orange` in their `colors.toml` file, although the
terminal never receives it as a numbered color. Function `themeOrange` in
`claude/statusline.ts` reads that value from the active theme on each run:

```text
~/.local/state/omarchy/current/theme/colors.toml
  orange = "#d0772b"   ->  direct color #d0772b
  missing or invalid   ->  256-color 166, #d75f00
```

The fallback covers machines without Omarchy and the themes that define no
orange. Of the 24 themes that ship with Omarchy, those are White, Solitude, and
Last Horizon.

## Workspace Directory

The folder icon `` matches the shell prompt. Claude Code and Antigravity
prefer `workspace.project_dir` so the path stays tied to the project when
a command runs elsewhere. They fall back to `workspace.current_dir`, then
`cwd`. Codex exposes `thread.workspace.cwd`. The Git branch belongs to
the displayed path. Antigravity displays its mode in place of a branch.

New Herdr panes default to `~/boku` unless the caller supplies a directory.
The footer displays what the client reports. It cannot change where a chat
starts or tell you which worktree a particular command touched.

## Context Window in the Status Line

Read `󰧑 86% (400K)` as 86% of a 400,000-token working window in use.
The percentage comes from the client. The size explains what the client
measured. We round the size to whole thousands or millions because the
line has to fit in a split pane. We omit the size when we cannot tell
which window the percentage refers to.

Showing the model maximum beside the percentage gave a misleading result
in two clients. On 2026-12-28 we opened fresh sessions on Userbox, asked
for a short reply, and compared each footer with the client's own usage
data. These were the windows in those sessions. The renderer looks up
the size on each update so a different model or setting can change it.

| Client | What we saw | How the footer gets the size |
| --- | --- | --- |
| Claude Code 2.1.358, Opus 5.6 | 48,011 input tokens at 12%. The model maximum was 1M. | Compare the rounded percentage against the available window sizes. Only 400K fit. `/autocompact` confirmed it. |
| Antigravity 1.6.4, Gemini Carbon | 26,725 input tokens at 5.2197265625%. The maximum was 1,048,576. | Divide 26,725 by 0.052197265625 to get 512K. A second turn gave the same result. `/context` confirmed the server's 512K ceiling. |
| Codex 0.180.0, GPT-6.3 Astra | Codex reported a usable window of 258,400 tokens. | Display 258K. Codex subtracts a 12K baseline from both usage and capacity before calculating its percentage. |

Claude's rounded percentage can fit several sizes early in a conversation.
A custom size outside the menu can also fool the estimate. Check
`/autocompact` before using that number in an experiment.

### What the Colors Mean

Color follows the displayed percentage after rounding. All three clients
use the same boundaries so a glance across panes tells you which chats
have used the largest share of their window.

| Displayed usage | Color |
| --- | --- |
| 0% to 59% | Cyan |
| 60% to 92% | Yellow |
| 93% to 100% | Red |

The earlier rule turned red at 72%. An Opus session could still have
about 79K tokens to go at that point (367K minus 72% of 400K).
Reserving red for the last few percent makes that warning less frequent.

**A chat can compact while the indicator is yellow.** Claude Code usually
compacts near 367K of 400K, around 92%. Astra's default limit corresponds
to about 94% on screen. Gemini Carbon reported the full 512K as its
trigger. These are expectations from settings and client behavior.
The color changes neither trigger compaction nor predict reasoning quality.

We checked 59%, 60%, 92% and 93% with synthetic readings for all three
clients. The preview showed cyan, yellow, yellow and red respectively.
Model, branch and mode colors stay fixed when usage changes.

See the [Userbox measurements and calculations](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/stark/31-compaction-2026-12-28.md#how-to-read-the-brain-icon),
[Claude Code status fields](https://code.claude.com/docs/en/statusline#context-window-fields),
[Antigravity context command](https://antigravity.google/docs/cli/commands/context/)
and [Codex percentage calculation](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/protocol/src/protocol.rs#L2848-L2893).

## Considered Options

- **Keep exact shades.** Every theme would look the same, and a shade chosen
  for a dark background would stay hard to read on a light one.
- **Use the 256-color palette for everything.** It has more colors, including
  orange, but numbers 16 to 255 do not follow the theme.
- **Keep Codex's `status-*` colors.** Colors such as `status-model` follow the
  Codex theme setting. Someone would have to change that setting each time the
  Omarchy theme changes.
- **Read every color from the Omarchy theme file.** This would follow the theme,
  but it adds a file dependency for colors the terminal already supplies. Other
  machines would need a fallback for each one.
- **Use ANSI yellow or red for Claude.** Both follow the theme, but they would
  match the context warnings. Antigravity accepts that overlap for yellow.
- **Use ANSI colors, plus the theme's orange for Claude.** Chosen. One color
  depends on the theme file, and it has a fallback.

## Consequences

Changing the Omarchy theme changes all three status lines without editing or syncing
this repo. The scripts hold no copy of any theme's palette.

The theme author controls the result, which has some costs:

- A color name is not a promise. Red is `#50f872`, a green, in Hackerman, so the
  93% warning does not look red there. Orange is a blue in Lumon and Lupine.
- Orange in Catppuccin is `#f6b6ab`, a pale peach. It still differs from the
  Codex cyan.
- Magenta in Catppuccin Latte has a contrast ratio of 2.3, so the branch is
  faint in that theme.
- The Claude script depends on where Omarchy keeps the active theme. If that
  path changes, the model falls back to the fixed orange and nothing else
  breaks.

## Changing a Status Line

1. Pick one of the 16 ANSI colors for a new part.
2. Keep red for warnings, and use yellow only for warnings, the Antigravity
   model, and its `yolo mode` badge.
3. Keep the Claude model orange, the Antigravity model yellow, and the Codex
   model cyan.
4. If ANSI has no suitable color, read one from the theme file and give it a
   fallback.
5. Check the result in a light theme and a dark theme.
6. Update the color tests and the table under [Decision](#decision).

## Checking the Colors

Print the raw codes that the Claude script sends:

```sh
echo '{"cwd":"'"$PWD"'","vim":{"mode":"INSERT"},"model":{"id":"opus"},
  "context_window":{"used_percentage":60}}' \
  | bun claude/statusline.ts | cat -v
```

Codes `34`, `33`, and `35` are ANSI blue, yellow, and magenta. The model starts
with `38;2;` when the theme supplies an orange, or `38;5;166` when it does not.

Run the shared and client tests.

```sh
just test-statusline
```

## Scope and Related Files

This record covers Claude Code, Codex, and Antigravity CLI. The Grok status line
in `grok/statusline.sh` uses the same context colors and shows the current
directory because Grok has no project directory field. Its other colors
use exact onedark shades. Claude Code draws the
line below the status line itself, with colors from its own theme file.

- [Claude Code status line](../claude/statusline.ts) and its
  [setup notes](../claude/README.md)
- [Antigravity status line](../gemini/statusline.ts) and its
  [setup notes](../gemini/README.md)
- [Shared status line builder](../aicli/statusline.ts)
- [Codex footer](../codex/statusline.ts) and its
  [setup notes](../codex/README.md#custom-footer)
- [Grok status line](../grok/statusline.sh)
- [Claude Code status line docs](https://code.claude.com/docs/en/statusline.md)
- [Codex custom status line request](https://github.com/openai/codex/issues/17827)
- [WCAG contrast minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

## Status

Accepted
