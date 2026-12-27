# ADR04: Reconcile Managed Links With Bun

## Context

Command `just sync` creates workstation symlinks, and command `just health`
checks them. The Bash implementation did filesystem work through small
external commands for each row. The Python port moved that work into one
process, shared the logic between sync and health, and switched the manifests
to JSON Lines. The manifests use named paths and an optional OS selector.

The earlier Bash and Python measurements are in the [benchmark log](../benchmarks.md).
A separate paired experiment used an apply-only Bun prototype. It measured
34.3 ms for a fresh home and 40.9 ms on repeat, against 73.4 ms and 73.5 ms
for the Python implementation. The prototype did not cover the full check
mode and validation behavior.

## Decision

Use dependency-free Bun TypeScript for the link reconciler. Call script
`linux/zsh/symlinks.ts` directly to detect the OS, read the manifests, and reconcile
the links. Sync already boots Bun before calling the link step,
and Bun's `node:fs` APIs cover link creation, checks, backups, and retirement.
The same implementation serves both `apply` and the read-only `check` mode.

Keep the `src`, `dst`, and optional `os` fields. Read the managed and
retired manifests before applying changes. Keep a numbered backup when a
native Linux link replaces a file, and retire a link only while it resolves
to the recorded source.

## Considered Options

- Keep Python. Its standard library already handled the full contract and
  the port showed the value of moving the link work into one process.
- Use Bun. The repo already uses it for bootstrap and test tooling. The
  completed port passed the same behavioral checks and took less time in
  the paired benchmark.

## Consequences

No additional runtime or package is required for the link step after Bun
bootstrap. The tests cover XDG config paths, platform gates, duplicate
fields and destinations, dangling links, backup preservation, and guarded
retirement. Run `bun --no-install linux/zsh/symlinks.ts check` from the checkout to
check links on their own.

### Completed Port Benchmark

Measured on userbox running native Ubuntu ARM64. Each pair timed the original
`bash symlinks.sh` wrapper for a fresh scratch home and then a second apply in
the same home. The Python wrapper from commit `ee3543b` and the completed Bun
wrapper used the same checkout, manifests, and custom XDG config path. Their
order alternated across pairs. The table reports 10 measured pairs per
implementation after two warm-up pairs.

| Implementation | Fresh median | Fresh range | Repeat median | Repeat range |
| --- | ---: | ---: | ---: | ---: |
| Python, JSONL | 62.2 ms | 48.4 to 112.4 ms | 62.3 ms | 47.2 to 99.2 ms |
| Bun, JSONL | 35.6 ms | 20.4 to 45.3 ms | 48.2 ms | 28.7 to 94.0 ms |

The repeat-run ranges overlap. These timings cover the link step alone.

## Related Decisions

- [ADR01](01-offline-safe-zsh-startup.md) covers the shell startup files that
  this step links into the home directory.
- [ADR02](02-locked-bun-global-tools.md) made Bun the JavaScript runtime on each
  workstation.

## Status

Implemented
