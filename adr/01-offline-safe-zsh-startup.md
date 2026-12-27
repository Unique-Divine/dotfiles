# ADR01: Keep Zsh Startup Offline-Safe

## Context

Opening a terminal used to take about nine seconds. On 2026-08-16, ten runs of
command `zsh -ic exit` averaged 9.39 s, and the fastest took 9.02 s.

Interactive Zsh was doing far more than showing a prompt. It loaded a plugin
framework, set up version managers for languages that most terminals never
used, registered completions, and ran sync jobs. One of those jobs started a
Bun process in every new shell to copy Cursor settings.

This caused two kinds of trouble:

- **Slow every time.** The cost applied to each terminal tab and each pane,
  even when the shell was opened for one short command.
- **Dependent on the network.** Work that reaches the network during startup
  can hang when the connection is weak. A terminal is often the tool needed to
  fix that connection.

The first measurement was also misleading. It timed the whole life of the
shell process, including exit. It could not say when the prompt accepted
typing, which is the delay a person notices.

## Decision

Keep shell startup local. Opening a shell must not install, update, or
download anything, and it must not wait for the network.

- **Put work in the right file.** File `linux/zsh/zshenv` holds environment
  variables and basic `PATH` setup, because Zsh reads it for every command,
  including scripts. File `linux/zsh/zshrc.zsh` holds interactive behavior,
  such as the prompt, keys, and aliases.
- **Install and update on request.** Commands such as `just sync` do this work,
  where a delay or an error is visible.
- **Remove before optimizing.** Delete setup for tools that nobody uses instead
  of making it faster.
- **Defer what typing does not need.** Completions and version managers can
  load after the prompt appears or on first use.

## What Can Be Deferred

Deferred work has to be safe to run late. A background process cannot change
the variables, functions, or aliases of the shell that started it, so running
`source` in the background does nothing useful.

| Work | Where it belongs |
| --- | --- |
| `PATH`, editor, and SSH agent address | Startup, for every shell |
| Prompt, key bindings, and aliases | Startup, for interactive shells |
| Completions | After the first prompt |
| Version managers such as Goenv | After the prompt or on first use |
| Installing tools and copying settings | `just sync` |

## Measuring Startup

Command `just bench-zsh` measures two different moments:

- **Synchronous startup** (`--mode init`): The startup files have finished.
- **Prompt ready** (`--mode prompt`): The shell accepts typing. Deferred work
  may still be loading.

Check both. Moving work out of startup improves the first number, but it can
still delay the second.

| Date | Change | Synchronous | Prompt ready |
| --- | --- | ---: | ---: |
| 2026-08-23 | Before the plugin cleanup | 1845 ms | 2594 ms |
| 2026-08-23 | Explicit plugins, with safe ones deferred | 1411 ms | 1896 ms |
| 2026-08-24 | Goenv deferred | 481 ms | 1013 ms |
| 2026-08-25 | Completions deferred | 494 ms | 841 ms |
| 2026-09-09 | `ud` completions added, median | 167 ms | 282 ms |

These are separate checkpoints with different sample sizes, and activity on the
machine moved the results between runs. Read them as a direction, not as the
exact saving of each change. The [benchmark log](../benchmarks.md) has the
methods.

## Considered Options

- **Keep everything and show a prompt early.** Powerlevel10k can draw a prompt
  before startup finishes. That hides slow work, but network calls and broken
  setup remain.
- **Defer everything.** Startup looks fast, but the first command can run before
  its `PATH` or variables exist.
- **Update tools in the background from each shell.** Tools stay current, but
  versions change without anyone asking, and errors are easy to miss.
- **Keep startup local and defer selected work.** Chosen.

## Consequences

A new shell reaches its prompt without waiting for installs or network lookups.
Scripts and agent commands get the environment they need without loading the
interactive setup.

There are costs:

- Tools and settings can fall behind until someone runs `just sync`.
- Deferred features may not be ready in the first moments after the prompt.
- A change that moves work between stages needs both measurements.

Bash became the default shell on 2026-12-17, and the rule still applies. File
`linux/bash/shell-env.sh` holds the shared environment, and file
`linux/bash/bashrc.sh` holds the interactive setup. Without a terminal attached,
Bash started in a median of 14 ms and Zsh in 63 ms. That test is not directly
comparable with the table above.

## Related Decisions

- [ADR02](02-locked-bun-global-tools.md) and [ADR03](03-mise-binary-versions.md)
  move tool installs into `just sync`, so startup does not need to install
  anything.
- [ADR04](04-bun-managed-links.md) covers the links that put these startup files
  in the home directory.

Sources:

- [Zsh startup epic](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/26-08-16-dotfiles/01-zsh-startup.md)
- [Zsh cleanup epic](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/26-08-16-dotfiles/02-zsh-configuration-cleanup.md)
- [Bash migration epic](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/26-08-16-dotfiles/26-bash-migration.md)
- [Zsh startup files](https://zsh.sourceforge.io/Doc/Release/Files.html)

## Status

Accepted
