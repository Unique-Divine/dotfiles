// Scenario corpus for `git_mf <target>`. Every scenario builds a real
// repository state, runs --dry-run (which must change nothing but
// remote-tracking refs), then runs for real and checks that the result
// matches the plan. A disagreement means the plan logic is wrong.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { cleanup, copyFixture, jqDir, ok, repoPair, sh } from "./git-test-repo"

const gitMf = join(resolve(import.meta.dir), "git_mf")

afterEach(cleanup)

type Repo = Awaited<ReturnType<typeof repoPair>>

type Scenario = {
  name: string
  setup: (r: Repo) => Promise<void>
  target?: string
  /** Extra flags after the target, passed through to git merge. */
  args?: string
  /** Text the "git_mf: plan: ..." line must contain. */
  plan: string
  code: number
  /** Exit code of --dry-run when it can't know the outcome. Default: code. */
  dryCode?: number
  /** Text both runs must print besides the plan. */
  says?: string
  /** Branch after a successful real run; "" means detached. */
  branch?: string
  /** Ref the real run must end up containing. Default: origin/<target>. */
  includes?: string
}

/** Everything a run could change, apart from refs/remotes. */
const snapshot = (dir: string) =>
  ok(
    dir,
    [
      "git rev-parse HEAD",
      "git branch --show-current",
      "git for-each-ref --format='%(refname) %(objectname)' refs/heads",
      "git status --porcelain=v1 --untracked-files=all",
      "git stash list",
      "ls \"$(git rev-parse --git-dir)\" | grep -E 'MERGE_HEAD|rebase|CHERRY|REVERT' || true",
    ].join(" && "),
  )

const feature = (r: Repo, file = "feature.txt", content = "f") =>
  ok(
    r.clone,
    `git switch -q -c feature && printf '${content}\\n' > ${file} && git add -A && git commit -qm feature`,
  )

/** Commit a 12-line file on both sides so rename detection has material. */
async function sharedLongFile(r: Repo) {
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\\n")
  await r.pushUpstream(lines, "long.txt")
  await ok(r.clone, "git pull -q")
}

const scenarios: Scenario[] = [
  {
    name: "fast-forward on main",
    setup: async (r) => void (await r.pushUpstream("two")),
    plan: "fast-forward",
    code: 0,
    branch: "main",
  },
  {
    name: "already up to date",
    setup: async () => {},
    plan: "up-to-date",
    code: 0,
    branch: "main",
  },
  {
    name: "clean merge into a feature branch",
    setup: async (r) => {
      await feature(r)
      await r.pushUpstream("two")
    },
    plan: "update-local-target merge",
    code: 0,
    branch: "feature",
  },
  {
    name: "feature branch with no commits of its own fast-forwards",
    setup: async (r) => {
      await ok(r.clone, "git switch -q -c feature")
      await r.pushUpstream("two")
    },
    plan: "fast-forward",
    code: 0,
    branch: "feature",
  },
  {
    name: "rename on one side, edit on the other merges cleanly",
    setup: async (r) => {
      await sharedLongFile(r)
      await ok(
        r.clone,
        "git switch -q -c feature && git mv long.txt renamed.txt && git commit -qm rename",
      )
      const edited = Array.from({ length: 12 }, (_, i) =>
        i === 5 ? "edited" : `line ${i}`,
      ).join("\\n")
      await r.pushUpstream(edited, "long.txt")
    },
    plan: "merge",
    code: 0,
    branch: "feature",
  },
  {
    name: "content conflict",
    setup: async (r) => {
      await feature(r, "file.txt", "mine")
      await r.pushUpstream("theirs")
    },
    plan: "merge-conflict: file.txt",
    code: 3,
  },
  {
    name: "modify/delete conflict",
    setup: async (r) => {
      await ok(
        r.clone,
        "git switch -q -c feature && git rm -q file.txt && git commit -qm delete",
      )
      await r.pushUpstream("changed")
    },
    plan: "merge-conflict: file.txt",
    code: 3,
  },
  {
    name: "add/add conflict",
    setup: async (r) => {
      await feature(r, "new.txt", "mine")
      await r.pushUpstream("theirs", "new.txt")
    },
    plan: "merge-conflict: new.txt",
    code: 3,
  },
  {
    name: "binary conflict",
    setup: async (r) => {
      await ok(
        r.clone,
        "git switch -q -c feature && printf '\\000\\001mine' > bin.dat && git add . && git commit -qm bin",
      )
      await ok(
        r.peer,
        "printf '\\000\\002theirs' > bin.dat && git add . && git commit -qm bin && git push -q",
      )
    },
    plan: "merge-conflict: bin.dat",
    code: 3,
  },
  {
    name: "main diverged from origin",
    setup: async (r) => {
      await ok(
        r.clone,
        "printf x > local.txt && git add . && git commit -qm local",
      )
      await r.pushUpstream("two")
    },
    plan: "diverged",
    code: 3,
  },
  {
    name: "detached behind main switches to main",
    setup: async (r) => {
      await ok(r.clone, "git switch -q --detach HEAD")
      await r.pushUpstream("two")
    },
    plan: "detached-switch fast-forward",
    code: 0,
    branch: "main",
  },
  {
    name: "detached with no local main creates it",
    setup: async (r) => {
      await ok(r.clone, "git switch -q --detach HEAD && git branch -q -D main")
      await r.pushUpstream("two")
    },
    plan: "detached-switch up-to-date",
    code: 0,
    branch: "main",
  },
  {
    name: "detached at a commit that isn't on main",
    setup: async (r) => {
      await ok(
        r.clone,
        "git switch -q --detach && printf x > x && git add . && git commit -qm x",
      )
    },
    plan: "detached-stray",
    code: 4,
  },
  {
    name: "detached while local main has diverged",
    setup: async (r) => {
      await ok(r.clone, "git switch -q --detach HEAD")
      await ok(
        r.clone,
        "git switch -q main && printf x > x && git add . && git commit -qm x && git switch -q --detach HEAD~1",
      )
      await r.pushUpstream("two")
    },
    plan: "diverged",
    code: 3,
  },
  ...(["staged", "unstaged", "untracked"] as const).map((state) => ({
    name: `${state} changes`,
    setup: async (r: Repo) => {
      await r.pushUpstream("two")
      const change = {
        staged: "printf local > file.txt && git add file.txt",
        unstaged: "printf local > file.txt",
        untracked: "printf local > new.txt",
      }[state]
      await ok(r.clone, change)
    },
    plan: "dirty",
    code: 2,
  })),
  {
    name: "merge already in progress",
    setup: async (r) => {
      await feature(r, "file.txt", "mine")
      await r.pushUpstream("theirs")
      await sh(r.clone, "git fetch -q && git merge origin/main")
      await ok(r.clone, "printf resolved > file.txt && git add file.txt")
    },
    plan: "in-progress: merge",
    code: 5,
  },
  {
    name: "rebase already in progress",
    setup: async (r) => {
      await feature(r, "file.txt", "mine")
      await r.pushUpstream("theirs")
      await sh(r.clone, "git fetch -q && git rebase origin/main")
    },
    plan: "in-progress: rebase",
    code: 5,
  },
  {
    name: "target only exists locally",
    setup: async (r) => {
      await ok(
        r.clone,
        "git switch -q -c topic && printf t > t.txt && git add . && git commit -qm t",
      )
      await ok(r.clone, "git switch -q main && git switch -q -c feature")
    },
    target: "topic",
    plan: "fast-forward",
    code: 0,
    branch: "feature",
    includes: "topic",
  },
  {
    name: "target missing everywhere",
    setup: async () => {},
    target: "nope",
    plan: "missing-target",
    code: 1,
  },
  {
    name: "merge.ff=only in config still merges",
    setup: async (r) => {
      await ok(r.clone, "git config merge.ff only")
      await feature(r)
      await r.pushUpstream("two")
    },
    plan: "merge",
    code: 0,
    branch: "feature",
  },
  {
    name: "clean merge while local main is checked out in another worktree",
    setup: async (r) => {
      await feature(r)
      await ok(r.clone, `git worktree add -q ${r.root}/wt main`)
      await r.pushUpstream("two")
    },
    plan: "plan: merge",
    says: "local main is checked out in",
    code: 0,
    branch: "feature",
  },
  {
    name: "detached while main is checked out in another worktree moves HEAD",
    setup: async (r) => {
      await ok(
        r.clone,
        `git switch -q --detach HEAD && git worktree add -q ${r.root}/wt main`,
      )
      await r.pushUpstream("two")
    },
    plan: "plan: detached-advance",
    says: "local main is checked out in",
    code: 0,
    branch: "",
  },
  {
    name: "detached while local main is ahead of origin switches to main",
    setup: async (r) => {
      await ok(
        r.clone,
        "printf x > x && git add . && git commit -qm x && git switch -q --detach HEAD~1",
      )
    },
    plan: "detached-switch up-to-date",
    code: 0,
    branch: "main",
  },
  ...["-X theirs", "-Xtheirs", "--strategy-option=theirs"].map((args) => ({
    name: `content conflict with ${args} merges`,
    setup: async (r: Repo) => {
      await feature(r, "file.txt", "mine")
      await r.pushUpstream("theirs")
    },
    args,
    plan: "update-local-target merge",
    code: 0,
    branch: "feature",
  })),
  {
    name: "--allow-unrelated-histories merges an unrelated target",
    setup: async (r) => {
      await ok(
        r.peer,
        "git switch -q --orphan other && printf o > other.txt && git add other.txt && git commit -qm other && git push -q -u origin other && git switch -q main",
      )
    },
    target: "other",
    args: "--allow-unrelated-histories",
    plan: "plan: merge",
    code: 0,
    branch: "main",
  },
  {
    name: "a failed fetch is an error, not a missing branch",
    setup: async (r) => {
      await r.pushUpstream("two")
      await ok(r.clone, `git remote set-url origin ${r.root}/missing.git`)
    },
    plan: "fetch-failed",
    says: "does not appear to be a git repository",
    code: 1,
  },
  {
    name: "a pre-merge-commit hook that rejects leaves the branch as it was",
    setup: async (r) => {
      await feature(r)
      await r.pushUpstream("two")
      await ok(
        r.clone,
        "printf '#!/bin/sh\\necho hook says no >&2\\nexit 1\\n' > .git/hooks/pre-merge-commit && chmod +x .git/hooks/pre-merge-commit",
      )
    },
    plan: "merge",
    code: 1,
    // Hooks only run during a real merge, so a dry run can't predict this.
    dryCode: 0,
  },
]

describe("git_mf <target> scenarios", () => {
  test.each(scenarios)("$name", async (s) => {
    const r = await repoPair()
    await s.setup(r)
    const target = s.target ?? "main"
    const before = await snapshot(r.clone)

    const cmd = `${gitMf} ${target} ${s.args ?? ""}`
    const dry = await sh(r.clone, `${cmd} --dry-run`)
    expect(dry.stderr).toContain(`git_mf: plan: `)
    expect(dry.stderr).toContain(s.plan)
    expect(dry.stderr).toContain(s.says ?? "")
    expect(dry.code, dry.stderr).toBe(s.dryCode ?? s.code)
    expect(await snapshot(r.clone)).toBe(before)

    const real = await sh(r.clone, cmd)
    expect(real.stderr).toContain(s.plan)
    expect(real.stderr).toContain(s.says ?? "")
    expect(real.stderr).not.toContain("plan predicted")
    expect(real.code, real.stderr).toBe(s.code)

    if (s.code === 0) {
      if (s.branch !== undefined) {
        expect(await ok(r.clone, "git branch --show-current")).toBe(s.branch)
      }
      const includes = s.includes ?? `origin/${target}`
      expect(
        await sh(r.clone, `git merge-base --is-ancestor ${includes} HEAD`),
      ).toMatchObject({ code: 0 })
      expect(await ok(r.clone, "git status --porcelain")).toBe("")
    } else {
      expect(await snapshot(r.clone)).toBe(before)
    }
  })

  test("a clean merge also fast-forwards a local main you aren't on", async () => {
    const r = await repoPair()
    await feature(r)
    const upstream = await r.pushUpstream("two")
    const res = await sh(r.clone, `${gitMf} main`)
    expect(res.code, res.stderr).toBe(0)
    expect(await ok(r.clone, "git rev-parse main")).toBe(upstream)
  })

  test("a conflict names the files and the --agent rerun", async () => {
    const r = await repoPair()
    await feature(r, "file.txt", "mine")
    await r.pushUpstream("theirs")
    const res = await sh(r.clone, `${gitMf} main`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain("conflicts in: file.txt")
    expect(res.stderr).toContain("git_mf main --agent")
  })

  test("a rejected merge shows git's own message", async () => {
    const r = await repoPair()
    await feature(r)
    await r.pushUpstream("two")
    await ok(
      r.clone,
      "printf '#!/bin/sh\\necho hook says no >&2\\nexit 1\\n' > .git/hooks/pre-merge-commit && chmod +x .git/hooks/pre-merge-commit",
    )
    const res = await sh(r.clone, `${gitMf} main`)
    expect(res.stderr).toContain("merge failed without conflicts")
    expect(res.stderr).toContain("hook says no")
  })

  test("--dry-run prints each command it would run", async () => {
    const r = await repoPair()
    await feature(r)
    await r.pushUpstream("two")
    const res = await sh(r.clone, `${gitMf} main --dry-run`)
    expect(res.stderr).toContain("RUN git fetch --quiet . origin/main:main")
    expect(res.stderr).toContain(
      "RUN git merge --ff --no-edit --quiet origin/main",
    )
  })

  test("extra flags pass through to git merge", async () => {
    const r = await repoPair()
    await feature(r)
    await r.pushUpstream("two")
    const res = await sh(
      r.clone,
      `${gitMf} main --no-ff -m 'custom message' --dry-run`,
    )
    expect(res.stderr).toContain("--no-ff -m custom message origin/main")
  })

  test("flags git merge-tree can't model get a note in the plan", async () => {
    const r = await repoPair()
    await feature(r)
    await r.pushUpstream("two")
    const res = await sh(r.clone, `${gitMf} main --squash -s ours --dry-run`)
    expect(res.code, res.stderr).toBe(0)
    expect(res.stderr).toContain("git_mf: plan: update-local-target merge")
    expect(res.stderr).toContain(
      "can't model --squash -s ours; the real merge may not match this plan",
    )
  })
})

/** The argv a fake agent CLI received, one entry per argument. */
const agentArgs = async (root: string, name: string) =>
  (await readFile(join(root, `${name}.args`), "utf8")).trimEnd().split("\n")

/** A PATH with only the system tools and the given fake agent CLIs. */
async function fakeAgents(root: string, names: string[]) {
  const bin = join(root, "fake-bin")
  await mkdir(bin, { recursive: true })
  for (const name of names) {
    await writeFile(
      join(bin, name),
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${root}/${name}.args"\ncat > "${root}/${name}.stdin"\n`,
      { mode: 0o755 },
    )
  }
  return `${bin}:${jqDir}:/usr/bin:/bin`
}

describe("git_mf --agent", () => {
  test("hands a conflict to claude with the prompt", async () => {
    const { root, clone, pushUpstream } = await repoPair()
    await ok(clone, "git switch -q -c feature")
    await ok(clone, "printf mine > file.txt && git commit -qam mine")
    await pushUpstream("theirs")
    const PATH = await fakeAgents(root, ["claude", "codex"])

    const r = await sh(clone, `${gitMf} main --agent`, {
      PATH,
      BOKU_RUNLOG: "0",
    })
    // The fake agent merges nothing, and git_mf checks the repo rather than
    // trusting the agent's exit 0.
    expect(r.code, r.stderr).toBe(3)
    expect(r.stderr).toContain("agent outcome: no-change")
    const stdin = await readFile(join(root, "claude.stdin"), "utf8")
    expect(stdin).toContain(
      "# Merge a Branch From origin Into the Current Branch",
    )
    expect(stdin).toContain("conflicts in: file.txt")
    expect(await agentArgs(root, "claude")).toEqual([
      "-p",
      "--strict-mcp-config",
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      "Bash(git:*)",
      "Bash(just:*)",
      "Bash(bun:*)",
      "Bash(cargo:*)",
      "Read",
      "Edit",
      "Write",
      "Grep",
      "Glob",
    ])
    expect(await Bun.file(join(root, "codex.stdin")).exists()).toBe(false)
  })

  test("falls back to codex when claude is missing", async () => {
    const { root, clone } = await repoPair()
    await ok(clone, "printf local > file.txt")
    const PATH = await fakeAgents(root, ["codex"])

    const r = await sh(clone, `${gitMf} main --agent`, {
      PATH,
      BOKU_RUNLOG: "0",
    })
    expect(r.code, r.stderr).toBe(0)
    expect(await readFile(join(root, "codex.stdin"), "utf8")).toContain(
      "uncommitted changes",
    )
    const repo = await ok(clone, "git rev-parse --show-toplevel")
    // --approve-for-me implies workspace-write and conflicts with --sandbox.
    // Logging is off here, so this is the plain command; it also passes -o
    // with a temp file for codex's report. Streaming is covered in
    // git_mf.runlog.test.ts.
    const args = await agentArgs(root, "codex")
    expect(args.slice(0, 5)).toEqual([
      "exec",
      "-C",
      repo,
      "--approve-for-me",
      "-o",
    ])
    expect(args).not.toContain("-s")
    expect(args).not.toContain("--sandbox")
  })

  test("--dry-run names the agent without running it", async () => {
    const { root, clone } = await repoPair()
    await ok(clone, "printf local > file.txt")
    const PATH = await fakeAgents(root, ["claude"])

    const r = await sh(clone, `${gitMf} main --agent --dry-run`, { PATH })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stderr).toContain("RUN claude")
    expect(await Bun.file(join(root, "claude.stdin")).exists()).toBe(false)
  })

  test("with no agent installed says how to repair", async () => {
    const { root, clone } = await repoPair()
    await ok(clone, "printf local > file.txt")
    const PATH = await fakeAgents(root, [])

    const r = await sh(clone, `${gitMf} main --agent`, { PATH })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("neither claude nor codex")
  })
})

describe("git_mf review-2 fixes", () => {
  test("a branch named x/main on origin doesn't count as main", async () => {
    const r = await repoPair()
    // origin keeps only x/main; the clone still has a local main.
    await ok(r.peer, "git push -q origin main:x/main")
    await ok(
      r.remote,
      "git symbolic-ref HEAD refs/heads/x/main && git update-ref -d refs/heads/main",
    )
    const res = await sh(r.clone, `${gitMf} main`)
    expect(res.stderr).not.toContain("fetch-failed")
    expect(res.stderr).toContain("origin has no main; merging the local branch")
    expect(res.code, res.stderr).toBe(0)
  })

  test("with no origin remote, the local branch is merged", async () => {
    const r = await repoPair()
    await ok(
      r.clone,
      "git switch -q -c topic && printf t > t.txt && git add . && git commit -qm t",
    )
    await ok(
      r.clone,
      "git switch -q main && git switch -q -c feature && git remote remove origin",
    )
    const topic = await ok(r.clone, "git rev-parse topic")
    const res = await sh(r.clone, `${gitMf} topic`)
    expect(res.code, res.stderr).toBe(0)
    expect(res.stderr).toContain("no origin remote; merging the local branch")
    expect(await ok(r.clone, "git rev-parse HEAD")).toBe(topic)
  })

  test("--no-ff makes a merge commit where a fast-forward would do", async () => {
    const r = await repoPair()
    await ok(r.clone, "git switch -q -c feature")
    await r.pushUpstream("two")
    const dry = await sh(r.clone, `${gitMf} main --no-ff --dry-run`)
    expect(dry.stderr).toMatch(/plan: (update-local-target )?merge\n/)
    expect(dry.stderr).not.toContain("fast-forward")
    const res = await sh(r.clone, `${gitMf} main --no-ff`)
    expect(res.code, res.stderr).toBe(0)
    expect(await ok(r.clone, "git rev-list --parents -n1 HEAD | wc -w")).toBe(
      "3",
    )
  })
})

/**
 * Two machines sharing a superproject with one submodule, like boku with
 * dotfiles: the laptop pushes ud/userbox, homebox works on ud/homebox. Both
 * commit in the submodule and record the new pointer in the superproject.
 *
 * Building one takes about 740 ms of git processes and copying a built one
 * about 40-120 ms, so each distinct `subContent` is built once per file
 * and every test gets a private copy (see copyFixture). repoPair is not
 * cached: it builds in about 125 ms, which a copy would not beat.
 */
type SubContent = { laptop: string; homebox: string }
const defaultSub: SubContent = { laptop: "laptop.txt", homebox: "homebox.txt" }
const templates = new Map<string, Promise<string>>()
const templateRoots: string[] = []

async function buildMachinePair(subContent: SubContent): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "git-template-"))
  templateRoots.push(root)
  const remote = join(root, "remote.git")
  const peer = join(root, "peer")
  const g = "git -c protocol.file.allow=always"
  const subRemote = join(root, "sub.git")
  const seed = join(root, "sub-seed")
  await ok(root, `git init -q --bare --initial-branch=main ${remote}`)
  await ok(root, `git clone -q ${remote} ${peer}`)
  await ok(peer, "git switch -q -c main")
  await ok(
    peer,
    "printf 'one\\n' > file.txt && git add . && git commit -qm one",
  )
  await ok(peer, "git push -q -u origin main")
  await ok(root, `git init -q --bare --initial-branch=main ${subRemote}`)
  await ok(root, `git clone -q ${subRemote} ${seed}`)
  await ok(
    seed,
    "git switch -q -c main && printf 'a\\n' > a.txt && git add . && git commit -qm a && git push -q -u origin main",
  )
  await ok(
    peer,
    `${g} submodule add -q ${subRemote} sub && git commit -qm sub && git push -q`,
  )
  const machine = async (dir: string, branch: string, file: string) => {
    await ok(root, `${g} clone -q --recurse-submodules ${remote} ${dir}`)
    await ok(dir, `git switch -q -c ${branch}`)
    await ok(
      join(dir, "sub"),
      `git switch -q -c ${branch} && printf '${branch}\\n' > ${file} && git add . && git commit -qm ${branch}`,
    )
    await ok(dir, `git commit -qam "${branch} pointer"`)
  }
  const laptop = join(root, "laptop")
  await machine(laptop, "ud/userbox", subContent.laptop)
  await ok(join(laptop, "sub"), "git push -q -u origin ud/userbox")
  await ok(laptop, "git push -q -u origin ud/userbox")
  await machine(join(root, "homebox"), "ud/homebox", subContent.homebox)
  return root
}

function machineTemplate(subContent: SubContent): Promise<string> {
  const key = JSON.stringify(subContent)
  let t = templates.get(key)
  if (!t) {
    t = buildMachinePair(subContent)
    templates.set(key, t)
  }
  return t
}

async function machinePair(subContent: SubContent = defaultSub) {
  const root = await copyFixture(await machineTemplate(subContent))
  return { laptop: join(root, "laptop"), homebox: join(root, "homebox") }
}

/** Every ref of every repository under a template, as one comparable string. */
async function refSnapshot(root: string): Promise<string> {
  const repos = [
    "remote.git",
    "sub.git",
    "laptop",
    "laptop/sub",
    "homebox",
    "homebox/sub",
  ]
  const parts: string[] = []
  for (const repo of repos) {
    const refs = await ok(
      join(root, repo),
      "git for-each-ref && git rev-parse HEAD",
    )
    parts.push(`${repo}\n${refs}`)
  }
  return parts.join("\n")
}

let defaultSnapshot = ""

beforeAll(async () => {
  // Build the default fixture up front, so no test pays for it.
  defaultSnapshot = await refSnapshot(await machineTemplate(defaultSub))
}, 30_000)

afterAll(async () => {
  await Promise.all(
    templateRoots.map((p) => rm(p, { recursive: true, force: true })),
  )
})

describe("git_mf --subs", () => {
  test("merges the submodule, then the superproject, without pointer conflicts", async () => {
    const { homebox } = await machinePair()
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code, res.stderr).toBe(0)
    expect(res.stderr).toContain("submodule sub: git_mf ud/userbox")
    expect(await ok(homebox, "git status --porcelain")).toBe("")
    const pointer = await ok(homebox, "git ls-tree HEAD sub | awk '{print $3}'")
    expect(pointer).toBe(await ok(join(homebox, "sub"), "git rev-parse HEAD"))
    await ok(homebox, "git merge-base --is-ancestor origin/ud/userbox HEAD")
    await ok(
      join(homebox, "sub"),
      "git merge-base --is-ancestor origin/ud/userbox HEAD",
    )
    expect(await ok(join(homebox, "sub"), "ls")).toContain("homebox.txt")
  })

  test("without --subs, the pointer conflict still needs judgment", async () => {
    const { homebox } = await machinePair()
    const res = await sh(homebox, `${gitMf} ud/userbox`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain("merge-conflict: sub")
  })

  test("other uncommitted changes stop the run before any submodule moves", async () => {
    const { homebox } = await machinePair()
    await writeFile(join(homebox, "file.txt"), "local edit\n")
    const before = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(2)
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(before)
  })

  test("a submodule that needs judgment stops the run and leaves the superproject alone", async () => {
    const { homebox } = await machinePair({
      laptop: "same.txt",
      homebox: "same.txt",
    })
    const before = await ok(homebox, "git rev-parse HEAD")
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain(
      "preflight would stop with exit 3; nothing was changed",
    )
    expect(await ok(homebox, "git rev-parse HEAD")).toBe(before)
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
  })

  test("--dry-run predicts success and changes nothing", async () => {
    const { homebox } = await machinePair()
    const before = await snapshot(homebox)
    const subBefore = await snapshot(join(homebox, "sub"))
    const res = await sh(homebox, `${gitMf} ud/userbox --subs --dry-run`)
    expect(res.code, res.stderr).toBe(0)
    expect(res.stderr).toContain("git_mf: plan: merge")
    expect(await snapshot(homebox)).toBe(before)
    expect(await snapshot(join(homebox, "sub"))).toBe(subBefore)
  })

  test("a superproject conflict outside the pointers stops before any submodule moves", async () => {
    const { laptop, homebox } = await machinePair()
    await ok(
      laptop,
      "printf 'laptop\\n' > file.txt && git commit -qam laptop-file && git push -q",
    )
    await ok(
      homebox,
      "printf 'homebox\\n' > file.txt && git commit -qam homebox-file",
    )
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain("merge-conflict: file.txt")
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
  })

  test("--agent hands a superproject conflict to the agent after the submodules merge", async () => {
    const { laptop, homebox } = await machinePair()
    await ok(
      laptop,
      "printf 'laptop\\n' > file.txt && git commit -qam laptop-file && git push -q",
    )
    await ok(
      homebox,
      "printf 'homebox\\n' > file.txt && git commit -qam homebox-file",
    )
    const root = join(homebox, "..")
    const PATH = await fakeAgents(root, ["claude"])
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs --agent`, {
      PATH,
      BOKU_RUNLOG: "0",
    })
    // The fake agent resolves nothing, so the run still ends with exit 3,
    // but only after the submodule merged and the agent was asked.
    expect(res.code, res.stderr).toBe(3)
    expect(res.stderr).toContain("--agent takes it from there")
    expect(res.stderr).toContain("agent outcome: no-change")
    const stdin = await readFile(join(root, "claude.stdin"), "utf8")
    expect(stdin).toContain("conflicts in: file.txt")
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).not.toBe(subBefore)
  })

  test("--agent still stops on a staged change before any submodule moves", async () => {
    const { homebox } = await machinePair()
    await ok(homebox, "echo staged > staged.txt && git add staged.txt")
    const PATH = await fakeAgents(join(homebox, ".."), ["claude"])
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs --agent`, {
      PATH,
      BOKU_RUNLOG: "0",
    })
    expect(res.code, res.stderr).toBe(2)
    expect(res.stderr).toContain("nothing was changed")
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
  })

  test("--subs refuses on TARGET itself", async () => {
    const { homebox } = await machinePair()
    await ok(
      homebox,
      "git switch -q -c ud/userbox --track origin/ud/userbox 2>/dev/null || git switch -q ud/userbox",
    )
    const before = await ok(homebox, "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(1)
    expect(res.stderr).toContain("plan: subs-needs-branch")
    expect(await ok(homebox, "git rev-parse HEAD")).toBe(before)
  })

  test("an incoming pointer outside the submodule's TARGET stays a conflict", async () => {
    const { laptop, homebox } = await machinePair()
    // The laptop records a submodule commit that only exists on another branch.
    await ok(
      join(laptop, "sub"),
      "git switch -q -c side && printf 'side\\n' > side.txt && git add . && git commit -qm side && git push -q -u origin side",
    )
    await ok(laptop, "git commit -qam 'side pointer' && git push -q")
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain("plan: submodule-pointer: sub")
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
  })

  test("an incoming pointer outside the submodule's TARGET stops a fast-forward plan too", async () => {
    const r = await machinePair()
    // homebox with no superproject commits of its own would fast-forward.
    await ok(r.homebox, "git reset -q --hard HEAD~1")
    await ok(
      join(r.laptop, "sub"),
      "git switch -q -c side && printf 'side\\n' > side.txt && git add . && git commit -qm side && git push -q -u origin side",
    )
    await ok(r.laptop, "git commit -qam 'side pointer' && git push -q")
    const before = await ok(r.homebox, "git rev-parse HEAD")
    const res = await sh(r.homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(3)
    expect(res.stderr).toContain("plan: submodule-pointer: sub")
    expect(await ok(r.homebox, "git rev-parse HEAD")).toBe(before)
  })

  test("--subs refuses --squash, which would not move submodule heads", async () => {
    const { homebox } = await machinePair()
    const res = await sh(homebox, `${gitMf} ud/userbox --subs --squash`)
    expect(res.code).toBe(1)
    expect(res.stderr).toContain("--subs can't use --squash")
  })

  test("a submodule without TARGET is skipped, even with a branch ending in TARGET", async () => {
    const { laptop, homebox } = await machinePair()
    // A second submodule, recorded identically on both machines, with no ud/userbox.
    const g = "git -c protocol.file.allow=always"
    const root = join(laptop, "..")
    await ok(
      root,
      "git init -q --bare --initial-branch=master other.git && git clone -q other.git other-seed",
    )
    await ok(
      join(root, "other-seed"),
      "git switch -q -c master && printf 'o\\n' > o.txt && git add . && git commit -qm o && git push -q -u origin master",
    )
    // Only x/ud/userbox exists: TARGET must match refs/heads/ud/userbox exactly.
    await ok(
      join(root, "other-seed"),
      "git push -q origin HEAD:refs/heads/x/ud/userbox",
    )
    await ok(
      laptop,
      `${g} submodule add -q ${join(root, "other.git")} other && git commit -qm other && git push -q`,
    )
    await ok(
      homebox,
      `git fetch -q origin && ${g} merge -q --no-edit origin/ud/userbox~0 2>/dev/null || true`,
    )
    await ok(homebox, `git merge --abort 2>/dev/null; git reset -q --hard HEAD`)
    await ok(
      homebox,
      `${g} submodule add -q ${join(root, "other.git")} other 2>/dev/null || ${g} submodule update -q --init other`,
    )
    await ok(homebox, "git commit -qam 'other' || true")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs --dry-run`)
    expect(res.code, res.stderr).toBe(0)
    expect(res.stderr).toContain("submodule other has no ud/userbox; skipping")
    expect(res.stderr).not.toContain("missing-target")
    // A real run merges the machine-branch submodule and leaves the skipped one alone.
    const otherBefore = await ok(join(homebox, "other"), "git rev-parse HEAD")
    const real = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(real.code, real.stderr).toBe(0)
    await ok(homebox, "git merge-base --is-ancestor origin/ud/userbox HEAD")
    await ok(
      join(homebox, "sub"),
      "git merge-base --is-ancestor origin/ud/userbox HEAD",
    )
    expect(await ok(join(homebox, "other"), "git rev-parse HEAD")).toBe(
      otherBefore,
    )
    // Uncommitted work in a skipped submodule refuses the run.
    await writeFile(join(homebox, "other", "o.txt"), "local\n")
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const dirty = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(dirty.code).toBe(2)
    expect(dirty.stderr).toContain("uncommitted changes in submodule other")
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
    // This test runs git_mf nine times (about 0.3 s each with the run log
    // off) next to fixture setup, so it gets 15 s; the default 5 s fits the
    // others.
  }, 15_000)

  test("a staged change stops the run before any submodule moves", async () => {
    const { homebox } = await machinePair()
    await ok(homebox, "printf 'staged\\n' > new.txt && git add new.txt")
    const subBefore = await ok(join(homebox, "sub"), "git rev-parse HEAD")
    const res = await sh(homebox, `${gitMf} ud/userbox --subs`)
    expect(res.code).toBe(2)
    expect(await ok(join(homebox, "sub"), "git rev-parse HEAD")).toBe(subBefore)
  })

  test("the prebuilt fixture is unchanged after the --subs tests", async () => {
    // Copies must write to themselves; a push into the template would show
    // up here as a moved ref.
    const [template] = await Promise.all([machineTemplate(defaultSub)])
    expect(await refSnapshot(template)).toBe(defaultSnapshot)
  })
})
