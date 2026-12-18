# Keep Zsh Startup Offline-Safe

## Status

Accepted

## Context

Interactive Zsh startup used to do work with a wider scope than opening a
prompt. Network lookups and maintenance could slow down every terminal,
especially when a connection was weak or unavailable. Measuring when the shell
process exits also missed deferred work that affected when the prompt could
accept input.

## Decision

Keep synchronous shell startup local. Put environment variables and baseline
PATH setup in file `linux/zsh/zshenv`. Put interactive behavior in file
`linux/zsh/zshrc.zsh`. Install and update tools via explicit commands such as
`just sync`. Remove unused startup work and defer interactive work when early
input does not depend on it.

## Consequences

A new shell can reach its prompt without waiting for tool installs or network
lookups. Noninteractive commands still get the environment they need. Benchmark
both synchronous startup and prompt readiness when a change moves work between
the two.

- [Zsh startup epic](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/26-08-16-dotfiles/01-zsh-startup.md)
- [Dotfiles benchmark log](../benchmarks.md)
