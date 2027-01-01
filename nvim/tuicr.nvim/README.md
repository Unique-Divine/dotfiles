# tuicr.nvim

Command `:Tuicr` opens [tuicr](https://github.com/agavra/tuicr) in a Neovim tab
to review a file, folder, diff, pull request, or worktree. Comments stay in
tuicr's own sessions, where an agent can read them with command
`tuicr review comments`.

This is a prototype that lives in dotfiles. It needs Neovim 0.11 or later and
the `tuicr` command. Command `gh` lists pull requests, and oil.nvim is optional.

## Usage

| Command | What opens |
| --- | --- |
| `:Tuicr` | The current file, or the folder shown in Oil |
| `:Tuicr %` | The same |
| `:Tuicr PATH` | That file or folder |
| `:Tuicr -w` | Uncommitted changes |
| `:Tuicr -r main..HEAD` | A commit range |
| `:Tuicr pr` | A list of open pull requests |
| `:Tuicr pr --repo OWNER/REPO` | The same list for another repository |
| `:Tuicr pr 123` | That pull request; also accepts `OWNER/REPO#123` or a URL |
| `:Tuicr wt` | A list of this repository's worktrees |

In a list, press Enter to review, `r` to refresh, `q` to close, and `g?` for help. Normal
motions and `/` search work.

Tuicr runs in a normal Neovim terminal, so your terminal mappings work there.
Quitting tuicr leaves a shell in the same tab, in the repository's folder. Exit
the shell to close the tab.

Run `:help :Tuicr` for the full reference and `:checkhealth tuicr` to check the
setup.

## Why It Works This Way

- **Plain `:Tuicr` never opens a diff.** It reviews what is on screen, so the
  result does not depend on Git state.
- **Words choose what to review, and flags belong to tuicr.** The plugin passes
  flags through, so new tuicr flags work without a change here. Flag `--repo` is
  the exception, because tuicr has no such flag. It matches `gh`.
- **An unknown word is an error.** A mistyped path is not mistaken for a command.
  Use `./pr` for a file named `pr`.
- **Pull requests and worktrees have separate lists.** A worktree may have no
  pull request, and dozens of worktrees would bury the pull requests.
- **The list is an ordinary buffer.** It needs no picker plugin.
- **A worktree opens with all its work:** commits since it split from the
  default branch, plus uncommitted changes. It uses the last fetched copy of the
  default branch.
- **A pull request prints a loading line first.** Tuicr draws nothing until its
  `gh` calls return, so the tab would otherwise sit empty for seconds.
- **It behaves like running tuicr by hand in `:tab term`.** The plugin adds no
  terminal mappings, and quitting tuicr returns to a shell.
- **The current file is saved first**, because tuicr reads from disk. Oil
  buffers are not saved, because that would apply pending renames and deletes.
- **Tuicr runs from the repository that owns the file**, so a file in a
  submodule shows the submodule's changes.

## Help Tags

File `doc/tags` is generated and tracked, so help works on each machine without
an extra step. After changing a tag in `doc/tuicr.txt`, run
`:helptags nvim/tuicr.nvim/doc` from the dotfiles folder. The tests fail if the
file is out of date.

## Tests

```bash
nvim --headless -u NONE -l nvim/tuicr.nvim/tests/tuicr_test.lua
```
