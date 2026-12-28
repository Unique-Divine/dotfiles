# ADR03: Pin Upstream CLI Binaries With mise

## Context

Workstations previously installed CLI tools through distro repositories,
per-tool scripts, and source builds. Versions varied across systems. On
userbox, an expired apt signing key blocked GitHub CLI updates. Four
`cargo install` invocations accounted for 625 seconds of a roughly 19-minute
fresh dotfiles setup, as recorded in the IaC ADR.

## Decision

Use mise to install pinned upstream release binaries for workstation CLIs.
Keep the tool versions in file `mise/config.toml` and the per-platform
download URLs and checksums in file `mise/mise.lock`. Command
`just mise-install` installs the locked set. The system package manager owns
OS packages, and the Bun global manifest owns JavaScript packages.

## Considered Options

- Distro packages provide system integration, but package versions vary by
  release and distribution. Third-party repositories also need signing-key
  maintenance.
- Tools such as eget and ubi can fetch release archives. The workstation
  would need separate conventions for recording its installed set and
  exposing the tools to shells.
- Source builds remain useful for development. Published binaries avoid
  compiling the same tool on each workstation.

## Consequences

A version bump has a reviewable config and lockfile diff. Mise shims select
the configured binary, and the sync command exposes active tools in
`~/.local/bin` for shells that do not read `zshenv`. The health check
detects missing or shadowed tools. Maintaining the lock requires an upstream
artifact for each supported platform.

The IaC repository drew on this workstation migration for its own tool
pins. That repository has a separate rollout and runner constraints.

## Related Decisions

- [ADR01](01-offline-safe-zsh-startup.md) keeps installs out of shell startup.
- [ADR02](02-locked-bun-global-tools.md) covers tools that are JavaScript
  packages.

Sources:

- [Original installer comparison](https://github.com/Unique-Divine/dotfiles/issues/94#issuecomment-6759352765)
- [Mise and shims journal](https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/26-08-16-dotfiles/17-mise-and-shims-journal.md)
- [Dotfiles mise setup](../mise/README.md)
- [IaC mise ADR](https://github.com/NibiruChain/iac/blob/main/docs/03-mise-binary-versions.md)

## Status

Implemented
