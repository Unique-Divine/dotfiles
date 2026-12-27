# ADR02: Manage Global JavaScript Tools With Bun

## Context

Some command-line tools and Neovim language servers are JavaScript packages
that are installed once per machine. Running `bun add -g` or `npm install -g`
changes that set without leaving a record in Git.

Machines drifted apart as a result. A tool could work on one workstation and be
missing or older on another, and a new machine had no list to install from.

Bun already ran this repo's JavaScript and TypeScript scripts and installed its
dependencies. Keeping Node.js and npm only for global tools would mean a second
runtime and a second package manager to maintain.

## Decision

Use Bun for the workstation's global JavaScript tools, and keep the list in Git.

- File `bun/global/package.json` names each package with an exact version.
- File `bun/global/bun.lock` records the exact version of every dependency.
- Command `just bun-sync` installs that set. Command `just sync` includes it.
- Commands `just bun-add` and `just bun-drop` change both files together.

Do not run `bun add -g` or `bun remove -g`. Bun's global directory is a link to
the tracked directory, so those commands edit files in Git. They can record a
version range such as `^2.21.2`, or a path that exists on one machine.

## How Drift Is Caught

| Problem | What catches it |
| --- | --- |
| A version range, tag, or local path in the manifest | `just bun-policy`, which also runs in CI |
| A missing package or a wrong version | `just bun-health` |
| Another program earlier on `PATH` with the same name | `just bun-health` |
| The manifest and lockfile disagree | `just bun-policy`, with the command to fix it |

Sync refuses to run from another checkout, such as a pull request worktree. The
global tools would then point at a directory that can be deleted.

## Considered Options

- **Install global packages by hand.** This is quick for one machine, but nothing
  records what was installed.
- **Use npm for global tools.** This adds Node.js and npm to every machine when
  Bun already does the same work.
- **Use mise for these packages.** mise manages release binaries here. Installing
  Node through it also creates `npm` and `npx` commands that fail when that Node
  version is inactive.
- **Use Bun with a tracked manifest and lockfile.** Chosen. It uses a tool the
  repo already needs.

## Consequences

A checkout defines which versions a workstation installs, and a version change
is a diff that can be reviewed.

There are costs:

- Trying a package takes an extra step. Install it under a temporary
  `BUN_INSTALL` directory, or add it to the manifest.
- Commands `node` and `npx` run Bun and Bunx, so a tool that depends on exact
  Node.js behavior can fail.
- Command `npm` prints the Bun equivalent and exits with an error. Publishing
  still needs the real npm, which runs through Bun as a pinned package.

## Related Decisions

- [ADR01](01-offline-safe-zsh-startup.md) keeps installs out of shell startup.
- [ADR03](03-mise-binary-versions.md) covers command-line tools that are not
  JavaScript packages.
- [ADR04](04-bun-managed-links.md) uses Bun for the link step in `just sync`.

Sources:

- [Managed Bun tools](../bun/README.md)
- [Bun and Node policy](../mise/README.md#bun-only-no-node)

## Status

Implemented
