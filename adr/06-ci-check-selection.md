# ADR06: Select CI Checks in One Workflow

## Context

Continuous integration (CI) runs this repo's tests on GitHub for each pull
request (PR). The repo holds Rust, TypeScript, Lua, and shell code, and most
PRs touch only one or two of those areas.

Running every check on every PR wastes time and money. These are the total job
times from two PRs on 2026-12-27:

| PR | What ran | Total job time |
| --- | --- | ---: |
| [dotfiles#382](https://github.com/Unique-Divine/dotfiles/pull/382) | Bun tests and the status line checks | 121 s |
| [dotfiles#385](https://github.com/Unique-Divine/dotfiles/pull/385) | All Linux checks, because it edited the CI workflow | 524 s |

Running too few checks is worse, because a broken change can pass. The goal is
control over which tests apply to which change. With less time spent on
unrelated checks, a repo can afford more of the tests that matter and still ship
quickly.

The repo already selected checks by changed files, but nothing said that new
checks had to use the same setup. The first status line checks went into their
own workflow, which caused three problems:

- **A bad pattern looked fine.** The path `{claude,codex}/statusline*.py` works
  in the main workflow. GitHub's own `paths` setting does not expand braces, so
  the same pattern matched nothing. GitHub reported no error and skipped the
  checks.
- **The test missed it.** It compared the path list with a copy of itself. It
  never asked whether a real file would match.
- **The final result ignored it.** The checks could fail while the job that
  sums up the PR, `CI result`, passed.

## Decision

Run every PR check as a job in one workflow, `.github/workflows/ci.yml`. One job
decides which checks apply, and a final job confirms that each of them passed.

A check gets its own workflow only when it needs a separate schedule, release
steps, or manual inputs.

## How It Works

GitHub's `paths` setting can only turn a whole workflow on or off. This repo
uses [`dorny/paths-filter`](https://github.com/dorny/paths-filter), an
open-source GitHub Action. It gets the list of changed files, compares it with
named groups of path patterns, and returns `true` or `false` for each group.
Later jobs use those values to decide whether to run.

1. **Select the checks.** Job `Select checks` does this in three steps.
   1. The `dorny/paths-filter` action compares the changed files with the groups
      in `.github/filters.yml`.
   2. A script combines those matches with the event. A release tag, a weekly
      run, and a manual run each need different checks, whatever files changed.
   3. The script writes one `true` or `false` value per check, with a reason in
      the run summary.
2. **Run the selected checks.** Each check is its own job, so they run at the
   same time. A job that was not selected is skipped.
3. **Narrow the tests inside a check.** The Bun job covers many unrelated
   tests. On a PR, script `ci-bun.ts` uses the changed files to skip the groups
   that are not affected.
4. **Report one result.** Job `CI result` fails if a selected check failed, was
   cancelled, or never ran.

Most jobs call a `just` recipe, so the same commands run in CI and on a laptop.

## The Pattern

The pattern has four parts, and it can be copied to another repo.

- **Group files by what can break.** A group lists every input that can change a
  check's result. That includes source, tests, lockfiles, and shared scripts,
  not only the files beside the test.
- **Keep the decision in one place.** One job knows the event and the changed
  files. Other jobs only read its answer.
- **Run more when unsure.** Once CI selects the Bun job, an unmapped input or
  missing file list runs the full Bun suite. A file outside the Bun filters
  cannot select that job on its own.
- **Require what was selected.** A skipped job is fine only if the decision said
  to skip it.

### Choosing How Finely to Split

Split a check when it is slow and a clear set of files can affect it. Keep
checks together when they are fast or share most of their inputs, because each
job also spends time starting a machine and installing tools.

The status line checks show this. As Python scripts, they had their own job.
After they moved to TypeScript, they joined the Bun job, and `ci-bun.ts` selects
them by group. They kept their own recipe, `just test-statusline`, for local
use.

## Testing the Selection

Selection rules are code, and their failures are quiet: a wrong rule skips a
test and the PR turns green. Test them locally like other code, in three parts.

| Question | How to test it |
| --- | --- |
| Does this file select the right checks? | Pass real file names through the filter file and compare the selected groups |
| Does this event select the right checks? | Run the decision script with a PR, a tag, a manual run, and a schedule |
| Does a missing check fail the PR? | Give the result job a failed, cancelled, or skipped check |

Start each case from a realistic change, such as "someone edits the Codex
settings", and list the checks that should run. Do not compare the patterns with
a second copy of themselves. That passes even when a pattern matches nothing.

In this repo, `bun test ci-routing.test.ts ci-bun.test.ts` covers the selection.
The first file runs the same script text that CI runs, so the test and the
workflow cannot drift apart.

## Adding a Check

1. Write a `just` recipe for it.
2. Decide which files can change its result.
3. For a Bun test, add those files to a group in `ci-bun.ts`. For anything else,
   add a filter group and a job, and include the job in `CI result`.
4. Add a test case with a file that should select the check, and one that should
   not.

## When a Separate Workflow Is Fine

Workflow `libghostty-vt.yml` stays separate. It builds a dependency, with its
own monthly schedule, release inputs, and set of platforms. The cost is that
`CI result` does not cover its PR checks.

A separate workflow uses GitHub's `paths` setting, so list each directory in
full, without braces.

## Considered Options

- **Run everything on every PR.** No rule can be wrong, but a small edit would
  build Herdr, the slowest part of this repo's CI.
- **Use one workflow per check with GitHub's `paths` setting.** Each file is
  short. The rules end up in several places, and no job sees all the results.
- **Move the decision into its own script.** Nibiru does this for its Wasm VM
  workflow. It is easier to read and run than code inside YAML. The tests here
  already run the code from the workflow, so this can wait.
- **Replace `dorny/paths-filter` with our own tool.** Conditions could cover more
  than paths and live in tested code. The [design epic][design-epic] explores
  this.
- **Use one workflow with shared path groups.** Chosen. It extends the setup
  that most checks already used.

## Consequences

Small PRs run fewer checks, and one job says whether the PR is ready. A wrong
rule fails a local test when a case covers it.

There are costs:

- A forgotten input means a check is skipped when it should run. The full
  Bun suite on relevant `main` pushes catches some of these after the merge.
- Adding a job takes edits in several places in `ci.yml`.
- A PR that edits `ci.yml` runs all the Linux checks.
- The decision script is Bash inside YAML, which is harder to edit than a file
  of its own.

## Status

Accepted

[design-epic]: https://github.com/Unique-Divine/boku/blob/ud/userbox/epics/boku/26-12-27-ci-condition-filters.md
