import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import picomatch from "picomatch"

const filters = Bun.YAML.parse(
  await Bun.file(".github/filters.yml").text(),
) as Record<string, string[]>

// Match paths-filter v3's picomatch 2.x options and default OR predicate.
function affected(paths: string[]) {
  return Object.entries(filters)
    .filter(([, patterns]) =>
      paths.some((path) =>
        patterns.some((pattern) => picomatch(pattern, { dot: true })(path)),
      ),
    )
    .map(([domain]) => domain)
}

const cases: [string, string[], string[]][] = [
  [
    "Bun migration PR #64",
    [
      ".bun-version",
      ".github/workflows/test.yml",
      ".github/workflows/herdr-release.yml",
      "AGENTS.md",
      "bun.lock",
      "justfile",
      "windows/sharex/sharex.test.ts",
    ],
    ["bun", "validate"],
  ],
  ["Bun dependency", ["bun.lock"], ["bun", "validate"]],
  ["release scripts", ["herdr-release/publish.ts"], ["bun", "validate"]],
  ["Claude config docs", ["claude/README.md"], ["bun"]],
  ["ordinary docs", ["README.md", "AGENTS.md"], []],
  ["Herdr docs", ["herdr/docs/guide.md"], ["herdr_test"]],
  ["Herdr tests", ["herdr/tests/cli/panes.rs"], ["herdr_test"]],
  ["root Rust", ["ud/src/main.rs", "Cargo.lock"], ["rust"]],
  ["Rust fixtures", ["clipboard/tests/fixtures/payload.bin"], ["rust"]],
  [
    "vendored native input",
    ["herdr/vendor/libghostty-vt/build.zig"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "embedded TS",
    ["herdr/src/integration/assets/herdr-agent-state.ts"],
    ["bun", "herdr_native", "herdr_test"],
  ],
  [
    "Ghostty inputs",
    ["herdr/scripts/ghostty_inputs.py"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "Ghostty install",
    ["herdr/scripts/install_libghostty_vt.py"],
    ["herdr_native", "herdr_test"],
  ],
  ["native Cargo", ["herdr/Cargo.lock"], ["herdr_native", "herdr_test"]],
  ["native provenance", ["herdr/UPSTREAM.md"], ["herdr_native", "herdr_test"]],
  [
    "embedded skill",
    ["herdr/skills/herdr/SKILL.md"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "embedded schema",
    ["herdr/docs/api/herdr-api.schema.json"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "Windows packaging",
    ["herdr/scripts/package_windows_conpty.ps1"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "Windows Known Folders",
    ["windows/known-folders/sync.ps1"],
    [],
  ],
  [
    "Windows PowerShell profile",
    ["windows/terminal-profile/interactive.ps1"],
    [],
  ],
  [
    "hidden native config",
    ["herdr/.cargo/config.toml"],
    ["herdr_native", "herdr_test"],
  ],
  ["plugin source", ["herdr-jiyuu/src/main.rs"], ["herdr_jiyuu", "nvim"]],
  ["plugin metadata", ["herdr-jiyuu/herdr-plugin.toml"], ["herdr_jiyuu"]],
  [
    "plugin packaging workflow",
    [".github/workflows/herdr-jiyuu-package.yml"],
    ["bun", "herdr_jiyuu"],
  ],
  [
    "plugin release workflow",
    [".github/workflows/herdr-jiyuu-release.yml"],
    ["bun", "herdr_jiyuu"],
  ],
  [
    "native workflow",
    [".github/workflows/herdr-native-build.yml"],
    ["herdr_native", "herdr_test"],
  ],
  [
    "Herdr cache",
    [".github/actions/herdr-cache/action.yml"],
    ["herdr_native", "herdr_test"],
  ],
  ["Rust shell helper", ["linux/bash/bashlib.sh", "linux/zsh/ud/shell.sh"], ["bun", "rust", "nvim"]],
  ["legacy clipboard helper", ["bin/legacy-pbcopy"], ["bun", "rust"]],
  ["root orchestrator", [".github/workflows/ci.yml"],
    Object.keys(filters).filter((key) => key !== "routing")],
  ["editor", ["nvim/lua/core/bun-lsp.lua"], ["nvim"]],
  ["recipes", ["justfile"], ["bun"]],
  ["shared filters", [".github/filters.yml"], ["routing"]],
]
for (const [name, paths, domains] of cases) {
  test(`CI routes ${name}`, () => expect(affected(paths)).toEqual(domains))
}

test("deleted inputs and both sides of a rename retain their domains", () => {
  // paths-filter reports removed paths and both old and new paths for renames.
  expect(affected(["herdr/src/removed.rs"])).toEqual([
    "herdr_native",
    "herdr_test",
  ])
  expect(affected(["ud/src/old.rs", "herdr/src/new.rs"])).toEqual([
    "rust",
    "herdr_native",
    "herdr_test",
  ])
})

const workflow = Bun.YAML.parse(
  await Bun.file(".github/workflows/ci.yml").text(),
) as any
const routing = workflow.jobs.changes.steps.find(
  (step: any) => step.id === "decision",
)
const gate = workflow.jobs.result.steps.at(-1)

// Execute the workflow's real shell scripts, including output and summary writes.
async function runStep(script: string, env: Record<string, string>, cwd = ".") {
  const dir = await mkdtemp(join(tmpdir(), "dotfiles-ci-"))
  try {
    const output = join(dir, "output")
    const summary = join(dir, "summary")
    const result = Bun.spawnSync(["bash", "-c", script], {
      cwd,
      env: {
        ...process.env,
        ...env,
        GITHUB_OUTPUT: output,
        GITHUB_ENV: join(dir, "env"),
        GITHUB_STEP_SUMMARY: summary,
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
      environment: await readFile(join(dir, "env"), "utf8").catch(() => ""),
      output: await readFile(output, "utf8").catch(() => ""),
      summary: await readFile(summary, "utf8").catch(() => ""),
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function decide(
  event: string,
  ref: string,
  domains: string[] = [],
  repository = "Unique-Divine/dotfiles",
  manualSuite = "",
  temp = "",
) {
  const env: Record<string, string> = {
    RUNNER_TEMP: temp,
    EVENT_NAME: event,
    REF: ref,
    REPOSITORY: repository,
    MANUAL_SUITE: manualSuite,
  }
  for (const domain of Object.keys(filters)) {
    env[`PATHS_${domain.toUpperCase()}`] = String(domains.includes(domain))
  }
  const result = await runStep(routing.run, env)
  expect(result.code).toBe(0)
  expect(result.summary).toContain("Selected checks")
  return Object.fromEntries(
    result.output
      .trim()
      .split("\n")
      .map((line) => line.split("=")),
  )
}

const off = {
  platforms: "linux",
  prepare: "false",
  bun: "false",
  nvim: "false",
  rust: "false",
  herdr_native: "false",
  herdr_test: "false",
  herdr_jiyuu: "false",
  windows_verify: "false",
  validate: "false",
  publish: "false",
}

test("PRs and main pushes use component decisions and cross-dependencies", async () => {
  expect(
    await decide("pull_request", "refs/pull/65/merge", affected(["justfile"])),
  ).toEqual({ ...off, bun: "true" })
  expect(
    await decide("pull_request", "refs/pull/65/merge", affected(["bun.lock"])),
  ).toEqual({ ...off, bun: "true", validate: "true" })
  expect(
    await decide("push", "refs/heads/main", affected(["herdr/src/main.rs"])),
  ).toEqual({
    ...off,
    herdr_native: "true",
    herdr_test: "true",
    validate: "true",
  })
  expect(
    await decide(
      "pull_request",
      "refs/pull/186/merge",
      affected(["windows/known-folders/sync.ps1"]),
    ),
  ).toEqual(off)
  expect(
    await decide("pull_request", "refs/pull/65/merge", affected(["README.md"])),
  ).toEqual(off)
})

test("manual dispatch forces every component without publishing", async () => {
  expect(await decide("workflow_dispatch", "refs/heads/main")).toEqual(
    Object.fromEntries(
      Object.keys(off).map((key) => [
        key,
        key === "platforms" ? "all" : key === "publish" ? "false" : "true",
      ]),
    ),
  )
})

test("tag pushes run only the release pipeline and restrict publication to this repo", async () => {
  const release = {
    ...off,
    platforms: "all",
    prepare: "true",
    herdr_native: "true",
    validate: "true",
    publish: "true",
  }
  expect(
    await decide("push", "refs/tags/herdr-ud/v0.9.6", Object.keys(filters)),
  ).toEqual(release)
  expect(
    await decide("push", "refs/tags/herdr-ud/v0.9.6", [], "someone/dotfiles"),
  ).toEqual({ ...release, publish: "false" })
  expect(
    await decide("workflow_dispatch", "refs/tags/herdr-ud/v0.9.6"),
  ).toMatchObject({ publish: "false" })
})

test("missing or misspelled routing rules fail before path detection", async () => {
  const steps = workflow.jobs.changes.steps
  const index = steps.findIndex((step: any) => step.id === "paths")
  const guard = steps[index - 1]
  expect(guard.id).toBe("verify-routing")
  expect(guard.if).toBe(steps[index].if)
  expect((await runStep(guard.run, {})).code).toBe(0)
  const dir = await mkdtemp(join(tmpdir(), "dotfiles-filter-"))
  try {
    await mkdir(join(dir, ".github"))
    for (const routing of [undefined, [".github/filter.yml"]]) {
      await writeFile(join(dir, ".github/filters.yml"),
        JSON.stringify({ ...filters, routing }))
      const result = await runStep(guard.run, {}, dir)
      expect(result.code).not.toBe(0)
      expect(result.stderr).toContain("routing must match exactly")
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("filter edits select changed rules plus real path matches", async () => {
  const temp = await mkdtemp(join(tmpdir(), "dotfiles-rules-"))
  const run = (paths: string[] = []) =>
    decide("pull_request", "refs/pull/109/merge",
      affected([".github/filters.yml", ...paths]), undefined, "", temp)
  try {
    const base = join(temp, "base.yml")
    await writeFile(base, JSON.stringify(filters))
    expect(await run()).toEqual(off)
    await writeFile(base, JSON.stringify({ ...filters, bun: ["bun.lock"] }))
    expect(await run()).toEqual({ ...off, bun: "true" })
    expect(await run(["herdr/src/main.rs"])).toEqual({
      ...off, bun: "true", herdr_native: "true", herdr_test: "true", validate: "true",
    })
    await writeFile(base, JSON.stringify({ ...filters, herdr_jiyuu: [] }))
    expect(await run()).toEqual({ ...off, herdr_jiyuu: "true" })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("shared CI inputs stay Linux-only on pull requests and main pushes", async () => {
  for (const [event, ref] of [
    ["pull_request", "refs/pull/335/merge"],
    ["push", "refs/heads/main"],
  ] as const) {
    expect(await decide(event, ref, affected([".github/workflows/ci.yml"]))).toMatchObject({
      platforms: "linux",
      herdr_native: "true",
      herdr_jiyuu: "true",
      windows_verify: "false",
      nvim: "true",
      prepare: "false",
    })
  }
})

test("scheduled and manual weekly runs select macOS and Windows without publishing", async () => {
  const weekly = {
    ...off,
    platforms: "non-linux",
    herdr_native: "true",
    herdr_jiyuu: "true",
    validate: "true",
    windows_verify: "true",
  }
  expect(await decide("schedule", "refs/heads/main")).toEqual(weekly)
  expect(
    await decide("workflow_dispatch", "refs/heads/main", [], "Unique-Divine/dotfiles", "weekly"),
  ).toEqual(weekly)
})

for (const [file, linux, nonLinux] of [
  ["herdr-native-build.yml", 2, 3],
  ["herdr-jiyuu-package.yml", 2, 2],
] as const) {
  test(`${file} builds the selected targets and releases retain the full set`, async () => {
    const reusable = Bun.YAML.parse(
      await Bun.file(`.github/workflows/${file}`).text(),
    ) as any
    expect(reusable.on.workflow_call.inputs.platforms.default).toBe("all")
    expect(reusable.jobs.build.strategy.matrix).toContain("needs.targets.outputs.matrix")
    const select = reusable.jobs.targets.steps.find((step: any) => step.id === "select")
    async function targets(platforms: string, event = "push") {
      const result = await runStep(select.run, {
        PLATFORMS: platforms,
        EVENT_NAME: event,
      })
      expect(result.code).toBe(0)
      const matrix = JSON.parse(result.output.trim().slice("matrix=".length))
      return matrix.include.map((row: { target: string }) => row.target)
    }
    const routine = await targets("linux")
    expect(await targets("linux", "pull_request")).toEqual(
      file === "herdr-native-build.yml" ? ["x86_64-unknown-linux-musl"] : routine,
    )
    expect(routine).toHaveLength(linux)
    expect(routine.every((target: string) => target.includes("-linux-"))).toBe(true)
    const weekly = await targets("non-linux")
    expect(weekly).toHaveLength(nonLinux)
    expect(weekly.every((target: string) => !target.includes("-linux-"))).toBe(true)
    expect((await targets("all")).sort()).toEqual([...routine, ...weekly].sort())
  })
}

test("only same-repo PRs may use the verified Herdr profile", async () => {
  const step = workflow.jobs.changes.steps.find((s: any) => s.id === "runner")
  expect(step.if).toBe(
    "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository",
  )
  const profile = "namespace-profile-ud-4cpu-8gbram"
  for (const value of ["", "namespace-profile-unknown", profile]) {
    const result = await runStep(step.run, { PROFILE: value })
    expect(result.code).toBe(0)
    expect(result.output.trim()).toBe(value === profile ? `profile=${profile}` : "")
  }
})

test("Herdr installs Zig only for a stale Ghostty pin", async () => {
  const native = Bun.YAML.parse(
    await Bun.file(".github/workflows/herdr-native-build.yml").text(),
  ) as any
  for (const job of [workflow.jobs["herdr-test"], native.jobs.build]) {
    expect(
      job.steps.some((s: any) => s.uses === "./.github/actions/herdr-cache"),
    ).toBe(true)
    expect(JSON.stringify(job)).not.toMatch(/setup-zig|LIBGHOSTTY_VT_(OPTIMIZE|SIMD)/)
  }
  const cache = Bun.YAML.parse(
    await Bun.file(".github/actions/herdr-cache/action.yml").text(),
  ) as any
  const steps = cache.runs.steps
  const check = steps.find((s: any) => s.id === "ghostty")
  const mount = steps.find((s: any) => s.uses?.includes("nscloud-cache"))
  expect(mount.with.path).toContain("~/.cache/herdr/libghostty-vt")
  const prefetch = steps.find((s: any) => s.name === "Prefetch pinned libghostty-vt")
  expect(prefetch.if).toBe("steps.ghostty.outputs.python != ''")
  expect(prefetch.env.PYTHON_CMD).toBe("${{ steps.ghostty.outputs.python }}")
  expect(prefetch.env.BUILD_TARGET).toBe("${{ inputs.target }}")
  const target = "aarch64-unknown-linux-musl"
  const timed = await runStep(prefetch.run, {
    PYTHON_CMD: "echo",
    BUILD_TARGET: target,
  })
  expect(timed.code).toBe(0)
  expect(timed.stdout.trim()).toBe(
    `herdr/scripts/install_libghostty_vt.py --target ${target}`,
  )
  expect(timed.stderr).toMatch(/libghostty-vt prefetch: [0-9.]+ seconds/)
  const setup = steps.find((s: any) => s.uses?.includes("setup-zig"))
  expect(setup.if).toBe("steps.ghostty.outputs.source == 'true'")
  expect(setup.with.version).toBe("0.16.0")
  for (const os of ["Linux", "macOS", "Windows"]) {
    const command = os === "Windows" ? "python" : "python3"
    for (const status of [0, 1, 2]) {
      const result = await runStep(
        `${command}() {
          [[ "$*" == "herdr/scripts/ghostty_inputs.py --check-pin" ]] || return 99
          return ${status}
        }
        ${check.run}`,
        { RUNNER_OS: os },
      )
      expect(result.code, result.stderr).toBe(status === 2 ? 2 : 0)
      expect(result.output.trim()).toBe(
        [`python=${command}`, "source=true", ""][status]!,
      )
      expect(result.environment.trim()).toBe(
        status === 1 ? "LIBGHOSTTY_VT_SOURCE=1" : "",
      )
    }
  }
})

test("the legacy plugin branch selects only affected plugin checks", async () => {
  expect(
    await decide("push", "refs/heads/ud/herdr-jiyuu", Object.keys(filters)),
  ).toEqual({ ...off, herdr_jiyuu: "true" })
  expect(await decide("push", "refs/heads/ud/herdr-jiyuu", ["bun"])).toEqual(off)
})

const selectors: Record<string, keyof typeof off> = {
  bun: "bun",
  nvim: "nvim",
  "rust-test": "rust",
  clippy: "rust",
  "herdr-test": "herdr_test",
  jiyuu: "herdr_jiyuu",
  "jiyuu-release-build": "herdr_jiyuu",
  "windows-setup": "windows_verify",
  validate: "validate",
  build: "herdr_native",
  prepare: "prepare",
  publish: "publish",
}
function results(selected: Record<string, string>) {
  return {
    changes: { result: "success", outputs: selected },
    ...Object.fromEntries(
      Object.entries(selectors).map(([job, component]) => [
        job,
        {
          result:
            selected[component] === "true"
              ? "success"
              : "skipped",
        },
      ]),
    ),
  } as Record<string, { result: string; outputs?: Record<string, string> }>
}

for (const selected of [
  off,
  { ...off, bun: "true", validate: "true" },
  { ...off, windows_verify: "true" },
  { ...Object.fromEntries(Object.keys(off).map((key) => [key, "true"])), platforms: "all" },
]) {
  test(`aggregate accepts successful selections ${JSON.stringify(selected)}`, async () => {
    const result = await runStep(gate.run, {
      NEEDS: JSON.stringify(results(selected)),
    })
    expect(result.code).toBe(0)
    expect(result.summary).toContain("CI result")
  })
}

for (const [job, status, selected] of [
  ["changes", "failure", off],
  ["changes", "cancelled", off],
  ["bun", "failure", { ...off, bun: "true" }],
  ["jiyuu-release-build", "failure", { ...off, herdr_jiyuu: "true" }],
  ["jiyuu-release-build", "skipped", { ...off, herdr_jiyuu: "true" }],
  ["windows-setup", "failure", { ...off, windows_verify: "true" }],
  ["windows-setup", "skipped", { ...off, windows_verify: "true" }],
  ["build", "cancelled", { ...off, herdr_native: "true" }],
  ["prepare", "skipped", { ...off, prepare: "true" }],
  ["nvim", "skipped", { ...off, nvim: "true" }],
  ["publish", "skipped", { ...off, publish: "true" }],
  ["publish", "failure", { ...off, publish: "true" }],
] as const) {
  test(`aggregate rejects ${job} ${status}`, async () => {
    const needs = results(selected)
    needs[job]!.result = status
    const result = await runStep(gate.run, { NEEDS: JSON.stringify(needs) })
    expect(result.code).not.toBe(0)
    expect(result.stdout).toContain("::error::")
  })
}

test("only Ghostty source verification runs separately from the PR graph", async () => {
  const files = await Array.fromAsync(
    new Bun.Glob(".github/workflows/*.yml").scan("."),
  )
  const workflows = await Promise.all(
    files.map(
      async (file) => Bun.YAML.parse(await Bun.file(file).text()) as any,
    ),
  )
  const prWorkflows = workflows.filter((file) => file.on.pull_request !== undefined)
  expect(prWorkflows.map((file) => file.name).toSorted()).toEqual(["CI", "libghostty-vt"])
  const dependency = prWorkflows.find((file) => file.name === "libghostty-vt")
  expect(dependency.on.schedule).toEqual([{ cron: "23 3 1 * *" }])
  expect(dependency.on.pull_request.paths).toContain("herdr/vendor/libghostty-vt/**")
  expect(dependency.on.pull_request.paths).toContain("herdr/crates/ghostty-vt/source.rs")
  expect(dependency.on.pull_request.paths).not.toContain("herdr/**")
  expect(dependency.jobs.publish.if).toContain("github.event_name == 'workflow_dispatch'")
  expect(workflow.on.push.branches).toEqual(["main", "ud/herdr-jiyuu"])
  expect(workflow.on.push.tags).toEqual(["herdr-ud/*"])
  expect(workflow.on.schedule).toEqual([{ cron: "23 2 * * 0" }])
  expect(workflow.on.workflow_dispatch.inputs.suite.options).toEqual(["full", "weekly"])
  expect(workflow.concurrency["cancel-in-progress"]).toBe(
    "${{ github.event_name == 'pull_request' }}",
  )
  const detectors = workflows
    .flatMap((file) => Object.values(file.jobs))
    .flatMap((job: any) => job.steps ?? [])
    .filter((step: any) => step.uses === "dorny/paths-filter@v3")
  expect(detectors.length).toBe(1)
  expect(detectors[0].with.filters).toBe(".github/filters.yml")
  expect(detectors[0].with.base).toContain("github.event.before")
  expect(workflow.jobs.result.if).toBe("always()")
  expect(workflow.jobs.result.needs.toSorted()).toEqual(
    Object.keys(workflow.jobs)
      .filter((job) => !["result", "tag-jiyuu"].includes(job))
      .toSorted(),
  )
  expect(Object.keys(selectors).toSorted()).toEqual(
    Object.keys(workflow.jobs)
      .filter((job) => !["changes", "result", "tag-jiyuu"].includes(job))
      .toSorted(),
  )
  for (const [job, component] of Object.entries(selectors)) {
    expect(workflow.jobs[job].if).toBe(
      `needs.changes.outputs.${component} == 'true'`,
    )
  }
  expect(workflow.jobs.build.needs).toEqual(["changes", "validate"])
  expect(workflow.jobs.prepare.needs).toEqual(["changes", "validate", "build"])
  expect(workflow.jobs.prepare.if).toBe("needs.changes.outputs.prepare == 'true'")
})

test("Herdr Jiyuu package and native Herdr artifacts stay separate in shared CI", async () => {
  const packageFile = ".github/workflows/herdr-jiyuu-package.yml"
  const releaseFile = ".github/workflows/herdr-jiyuu-release.yml"
  const [packaging, release] = await Promise.all(
    [packageFile, releaseFile].map(
      async (file) => Bun.YAML.parse(await Bun.file(file).text()) as any,
    ),
  )
  expect(workflow.jobs["jiyuu-release-build"].uses).toBe(`./${packageFile}`)
  expect(release.jobs.package.uses).toBe(`./${packageFile}`)
  expect(release.on.push.tags).toEqual(["herdr-jiyuu/v*"])
  expect(release.on).toHaveProperty("workflow_dispatch")
  expect(release.jobs.publish.if).toContain("startsWith(github.ref, 'refs/tags/herdr-jiyuu/v')")
  expect(release.jobs.crate.needs).toEqual(["package", "publish"])
  expect(packaging.permissions).toEqual({ contents: "read" })
  expect(packaging.jobs.bundle.if).toBe("inputs.platforms == 'all'")
  const nativeDownload = workflow.jobs.prepare.steps.find(
    (step: any) => step.with?.pattern,
  )
  const nativeArtifact = picomatch(nativeDownload.with.pattern)
  for (const job of [packaging.jobs.build, packaging.jobs.bundle]) {
    const upload = job.steps.find((step: any) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    )
    expect(nativeArtifact(upload.with.name)).toBe(false)
  }
})

test("a passing main push tags and releases only a new herdr-jiyuu version", async () => {
  const job = workflow.jobs["tag-jiyuu"]
  expect(job.needs).toBe("result")
  for (const condition of [
    "needs.result.result == 'success'",
    "github.event_name == 'push'",
    "github.ref == 'refs/heads/main'",
  ]) {
    expect(job.if).toContain(condition)
  }
  const { version } = (
    Bun.TOML.parse(await Bun.file("herdr-jiyuu/Cargo.toml").text()) as any
  ).package
  const tag = `herdr-jiyuu/v${version}`
  const bin = await mkdtemp(join(tmpdir(), "tag-jiyuu-"))
  const log = join(bin, "log")
  try {
    await writeFile(
      join(bin, "gh"),
      '#!/bin/sh\ncase "$*" in *matching-refs*) printf "%s" "$REFS"; exit "$LOOKUP";; esac\necho "$*" >> "$LOG"\n',
      { mode: 0o755 },
    )
    const run = async (refs: string, lookup = "0") => {
      await writeFile(log, "")
      const { code } = await runStep(job.steps[1].run, {
        PATH: `${bin}:${process.env.PATH}`,
        GH_REPO: "o/r",
        GITHUB_SHA: "abc",
        LOG: log,
        REFS: refs,
        LOOKUP: lookup,
      })
      return [code, await readFile(log, "utf8")]
    }
    const released =
      `api repos/o/r/git/refs -f ref=refs/tags/${tag} -f sha=abc --silent\n` +
      `workflow run herdr-jiyuu-release.yml --ref ${tag}\n`
    expect(await run("")).toEqual([0, released])
    // A longer version shares the prefix that GitHub matches.
    expect(await run(`refs/tags/${tag}0\n`)).toEqual([0, released])
    expect(await run(`refs/tags/${tag}\n`)).toEqual([0, ""])
    expect(await run("", "1")).toEqual([1, ""])
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
})

test("a Herdr Jiyuu release retry accepts only output from the same commit", async () => {
  const release = Bun.YAML.parse(
    await Bun.file(".github/workflows/herdr-jiyuu-release.yml").text(),
  ) as any
  const publish = release.jobs.publish.steps.at(-1).run
  const registry = release.jobs.crate.steps.find((step: any) => step.id === "registry").run
  const dir = await mkdtemp(join(tmpdir(), "jiyuu-retry-"))
  const log = join(dir, "log")
  const sh = (script: string) => Bun.spawnSync(["bash", "-ec", script], { cwd: dir })
  try {
    sh(`mkdir assets herdr-jiyuu-9.9.9
      echo '{"git":{"sha1":"abc","dirty":true}}' > herdr-jiyuu-9.9.9/.cargo_vcs_info.json
      tar -czf dirty herdr-jiyuu-9.9.9
      echo '{"git":{"sha1":"abc"}}' > herdr-jiyuu-9.9.9/.cargo_vcs_info.json
      tar -czf crate herdr-jiyuu-9.9.9
      cd assets; echo one > a.tar.gz; sha256sum a.tar.gz > SHA256SUMS`)
    const stubs = {
      git: 'printf "abc\\t%s\\n" "$4"',
      curl: 'while [ "$1" != -o ]; do shift; done; cp "$CRATE" "$2"; printf "%s" "$STATUS"',
      gh: 'case "$*" in *PATCH*) echo patch >> "$LOG";; *slurp*) echo "[[$RELEASE]]";; *) echo "$RELEASE";; esac',
    }
    for (const [name, script] of Object.entries(stubs)) {
      await writeFile(join(dir, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    }
    const env = {
      PATH: `${dir}:${process.env.PATH}`,
      LC_ALL: "C",
      LOG: log,
      CRATE: join(dir, "crate"),
      GH_REPO: "o/r",
      RELEASE_TAG: "herdr-jiyuu/v9.9.9",
      GITHUB_REF_NAME: "herdr-jiyuu/v9.9.9",
      SOURCE_SHA: "abc",
    }
    const crate = async (STATUS: string, SOURCE_SHA = "abc", file = "crate") => {
      const { code, output } = await runStep(registry, {
        ...env,
        STATUS,
        SOURCE_SHA,
        CRATE: join(dir, file),
      })
      return [code, output]
    }
    expect(await crate("404")).toEqual([0, ""])
    expect(await crate("200")).toEqual([0, "published=true\n"])
    expect(await crate("200", "def")).toEqual([1, ""])
    expect(await crate("200", "abc", "dirty")).toEqual([1, ""])
    expect(await crate("503")).toEqual([1, ""])

    const digest = (file: string) =>
      sh(`sha256sum assets/${file}`).stdout.toString().split(" ")[0]
    const github = async (draft: boolean, archive = digest("a.tar.gz")) => {
      await writeFile(log, "")
      const RELEASE = JSON.stringify({
        id: 1,
        draft,
        tag_name: env.RELEASE_TAG,
        body: "Built from [dotfiles commit abc](https://github.com/o/r/commit/abc).",
        assets: [
          { name: "a.tar.gz", digest: `sha256:${archive}` },
          { name: "SHA256SUMS", digest: `sha256:${digest("SHA256SUMS")}` },
        ],
      })
      const { code } = await runStep(publish, { ...env, RELEASE }, join(dir, "assets"))
      return [code, await readFile(log, "utf8")]
    }
    expect(await github(true)).toEqual([0, "patch\n"])
    expect(await github(false)).toEqual([0, ""])
    expect(await github(false, "other")).toEqual([1, ""])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("macOS build setup installs only missing or mismatched pinned tools", async () => {
  const native = Bun.YAML.parse(
    await Bun.file(".github/workflows/herdr-native-build.yml").text(),
  ) as any
  const steps = native.jobs.build.steps
  const check = steps.find((step: any) => step.id === "macos-tools").run
  const install = steps.find((step: any) => step.name === "Install pinned macOS binaries")
  const verify = steps.find((step: any) => step.name === "Verify pinned macOS build tools").run
  const envPins = native.jobs.build.env
  const cmakeSpec = `aqua:Kitware/CMake@${envPins.HERDR_CMAKE_VERSION}`
  const ninjaSpec = `aqua:ninja-build/ninja@${envPins.HERDR_NINJA_VERSION}`
  expect(install.if).toContain("steps.macos-tools.outputs.install_args != ''")
  expect(install.with.install_args).toBe("${{ steps.macos-tools.outputs.install_args }}")
  expect(install.with.working_directory).toBe("${{ runner.temp }}")

  const bin = await mkdtemp(join(tmpdir(), "herdr-macos-build-tools-"))
  const fallback = join(bin, "prebuilt")
  const pathFile = join(bin, "github-path")
  try {
    await mkdir(fallback)
    for (const tool of ["bash", "awk", "dirname"]) {
      await symlink(Bun.which(tool)!, join(bin, tool))
    }
    for (const [path, script] of [
      [join(bin, "cmake"), 'printf "cmake version %s\\n" "$SYSTEM_CMAKE"'],
      [join(bin, "ninja"), 'printf "%s\\n" "$SYSTEM_NINJA"'],
      [join(fallback, "cmake"), 'printf "cmake version %s\\n" "$PREBUILT_CMAKE"'],
      [join(bin, "mise"), 'test "${MISE_FAIL:-0}" = 0 || exit 99; shift 2; printf "%s/%s\\n" "$FALLBACK" "$2"'],
    ] as const) {
      await writeFile(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    }
    const env = {
      PATH: bin,
      RUNNER_TEMP: bin,
      HERDR_CMAKE_VERSION: envPins.HERDR_CMAKE_VERSION,
      HERDR_NINJA_VERSION: envPins.HERDR_NINJA_VERSION,
      SYSTEM_CMAKE: envPins.HERDR_CMAKE_VERSION,
      SYSTEM_NINJA: envPins.HERDR_NINJA_VERSION,
      PREBUILT_CMAKE: envPins.HERDR_CMAKE_VERSION,
      FALLBACK: fallback,
      GITHUB_PATH: pathFile,
    }
    const exact = await runStep(check, env)
    expect(exact.code, exact.stderr).toBe(0)
    expect(exact.output).toBe("install_args=\n")
    expect((await runStep(verify, { ...env, INSTALL_ARGS: "", MISE_FAIL: "1" })).code).toBe(0)

    const mismatch = { ...env, SYSTEM_CMAKE: "3.19.0" }
    const cmakeOnly = await runStep(check, mismatch)
    expect(cmakeOnly.code, cmakeOnly.stderr).toBe(0)
    expect(cmakeOnly.output).toBe(`install_args=${cmakeSpec}\n`)
    await rm(join(bin, "ninja"))
    expect((await runStep(check, env)).output).toBe(`install_args=${ninjaSpec}\n`)
    expect((await runStep(check, mismatch)).output).toBe(`install_args=${cmakeSpec} ${ninjaSpec}\n`)
    await writeFile(join(bin, "ninja"), '#!/bin/sh\nprintf "%s\\n" "$SYSTEM_NINJA"\n', { mode: 0o755 })

    const selected = { ...mismatch, INSTALL_ARGS: cmakeSpec }
    const verified = await runStep(verify, selected)
    expect(verified.code, verified.stderr).toBe(0)
    expect(await readFile(pathFile, "utf8")).toBe(`${fallback}\n`)
    expect((await runStep(verify, { ...selected, MISE_FAIL: "1" })).code).toBe(99)
    expect((await runStep(verify, { ...selected, PREBUILT_CMAKE: "4.5.1" })).code).toBe(1)
  } finally {
    await rm(bin, { recursive: true, force: true })
  }
})

test("only cancellation on a superseded PR head can pass", async () => {
  const needs = results({ ...off, bun: "true" })
  needs.bun!.result = "cancelled"
  const run = (current: string) => runStep(gate.run, {
    NEEDS: JSON.stringify(needs),
    RUN_HEAD: "a".repeat(40),
    CURRENT_HEAD: current,
  })
  expect((await run("a".repeat(40))).code).not.toBe(0)
  expect((await run("")).code).not.toBe(0)
  const superseded = await run("b".repeat(40))
  expect(superseded.code).toBe(0)
  expect(superseded.summary).toContain("Superseded")
  needs.nvim!.result = "failure"
  expect((await run("b".repeat(40))).code).not.toBe(0)
})
