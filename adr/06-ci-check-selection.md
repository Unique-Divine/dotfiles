# Select CI Checks in One Workflow

## Status

Accepted

## Context

This repo holds Rust, TypeScript, Python, Lua, and shell code. Running every
check on every pull request (PR) would be slow, so CI picks checks from the
files that changed.

File `.github/workflows/ci.yml` makes most of these choices. It reads groups of
paths from `.github/filters.yml` and runs one job per selected group. The
README describes this setup, but no record said that new checks had to use it.

The first Python checks for the Codex status line went into a separate
workflow, `codex-footer.yml`, with its own path list. That caused three
problems:

- **A bad pattern looked fine.** The path `{claude,codex}/statusline*.py` works
  in `.github/filters.yml`, but GitHub's own `paths` setting does not expand
  braces. GitHub reported no error and skipped the checks.
- **The local test missed it.** The test compared the path list with a copy of
  itself. It never asked whether a real file name would match.
- **The final result ignored it.** Job `CI result` only sees jobs in `ci.yml`.
  The Python checks could fail while `CI result` passed.

The status lines now use TypeScript. The existing Bun job runs their tests.
Edits to `aicli/statusline.ts` select both client suites through `ci-bun.ts`.

## Decision

Run every PR check as a job in `.github/workflows/ci.yml`. Define its paths as a
group in `.github/filters.yml`, run it through a `just` recipe, and include it
in job `CI result`.

A separate workflow is allowed only when it needs its own schedule, release
steps, or manual inputs. See [When a Separate Workflow Is
Fine](#when-a-separate-workflow-is-fine).

## How It Works

```text
Pull request or push to main
  |
  v
Job "Select checks"
  1. dorny/paths-filter compares changed files with .github/filters.yml
  2. The decision step adds the event, tag, and manual inputs
  3. It writes one true or false output per component
  |
  v
One job per selected component, each running a just recipe
  |
  v
Job "CI result"
  Fails if a selected job failed, was cancelled, or did not run
```

Each part has one purpose:

| Part | Purpose |
| --- | --- |
| `.github/filters.yml` | Says which files belong to a component |
| Decision step in `ci.yml` | Combines file matches with the event that started CI |
| `just` recipe | Holds the commands, so CI and a local run do the same work |
| Job `CI result` | Gives one answer for the whole PR |

Separate jobs still run in parallel. Splitting the work does not need separate
workflow files, because each job calls its own recipe.

## Testing Selection Locally

File `ci-routing.test.ts` tests the choices without GitHub. It covers three
steps:

1. **File matching.** Each case passes real file names through
   `.github/filters.yml` and names the groups that should match.
2. **The decision step.** The test takes the Bash code out of `ci.yml` and runs
   it with different events, tags, and inputs.
3. **The final result.** The test passes job results to the `CI result` code
   and checks that failed or skipped jobs are rejected.

```sh
bun test ci-routing.test.ts
```

Test file names, not a copy of the pattern. A copy passes even when the pattern
matches nothing.

## Adding a Check

1. Add a `just` recipe that runs the check.
2. Add a group to `.github/filters.yml`. Include `.github/workflows/ci.yml`, so
   a change to the workflow runs the check.
3. Add the group to the outputs and decision step of job `changes` in `ci.yml`.
4. Add a job that depends on `changes` and runs the recipe.
5. Add the job to `needs` and to the job list in `CI result`.
6. Add cases to `ci-routing.test.ts` for a file that should select the check
   and for a failed job.
7. Add the check to the component table in the [README](../README.md).

## When a Separate Workflow Is Fine

Workflow `libghostty-vt.yml` stays separate. It has a monthly schedule, manual
inputs for publishing a dependency release, and its own build matrix. Its PR
checks use GitHub's `paths` setting, so `CI result` does not include them.

A workflow that uses GitHub's `paths` setting must list each directory in full,
without braces.

## Considered Options

- **One workflow per check with GitHub's `paths` setting.** Each file is short,
  but selection rules end up in several places with a second pattern syntax,
  and `CI result` cannot see the jobs.
- **Run every check on every PR.** No selection rules can be wrong, but a small
  documentation edit would build Herdr.
- **Move the decision step into its own script.** Nibiru does this for its Wasm
  VM workflow with `wasmvm-ci-policy.sh`. A separate file is easier to read and
  run. The tests here already run the code inside `ci.yml`, so this can wait.
- **Replace `dorny/paths-filter` with our own tool.** Conditions could then cover
  more than paths, in tested code instead of Bash. The
  [design epic][design-epic] looks at what that tool would need.
- **Use one workflow with shared path groups.** Chosen. It extends the setup
  that most checks here already use.

## Consequences

`CI result` covers every check in `ci.yml`, and one file shows which paths
select each check. A wrong pattern fails a local test when a case covers it.

There are costs:

- Adding a check takes edits in several places in `ci.yml`.
- A PR that changes `ci.yml` runs all the Linux checks, including Herdr.
- The decision step is Bash inside YAML, which is harder to edit than a script.

[design-epic]: https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/boku/26-12-27-ci-condition-filters.md
