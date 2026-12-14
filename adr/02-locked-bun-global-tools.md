# Manage Global JavaScript Tools With Bun

## Status

Implemented

## Context

A machine's global JavaScript tools could drift as packages were added or
upgraded outside Git. Fresh workstations needed the same CLIs and Neovim
language servers as existing ones. Bun already ran the repository's JavaScript
and TypeScript scripts and installed application dependencies.

## Decision

Use Bun for the workstation's global JavaScript toolchain. Declare exact
package versions in file `bun/global/package.json` and commit the companion
lockfile. Install through command `just bun-sync`, which also runs during
`just sync`. Use recipes `just bun-add` and `just bun-drop` to update both files.

## Consequences

A checkout defines which versions the workstation installs. Command
`just bun-health` detects package and executable drift. The compatibility
commands `node` and `npx` invoke Bun and Bunx. The `npm` shim points users to
the Bun equivalent, and registry workflows that require npm can invoke a
pinned npm package through Bun.

- [Managed Bun tools](../bun/README.md)
- [Bun and Node policy](../mise/README.md#bun-only-no-node)
