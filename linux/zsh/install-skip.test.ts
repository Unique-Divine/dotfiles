import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const dotfilesRoot = join(import.meta.dir, "../..")

/** Real path of a tool. Mise shims fail under the temporary home. */
const toolPath = (tool: string): string => {
  const mise = Bun.which("mise")
  const found = mise && Bun.spawnSync([mise, "which", tool])
  const path = found && found.success ? found.stdout.toString().trim() : null
  const resolved = path ?? Bun.which(tool)
  if (!resolved) throw new Error(`${tool} is required by this test`)
  return resolved
}
const tools = ["just", "rg", "jq"].map((tool) => [tool, toolPath(tool)] as const)

/**
 * Stands in for Cargo so the real recipes run in milliseconds. It logs each
 * requested build and installs a script that answers as the real CLI does.
 */
const fakeCargo = `#!/usr/bin/env bash
set -e
echo build >> "$BUILD_LOG"
bin="$HOME/.local/bin"
mkdir -p "$bin"
if [[ "$*" == *gh-rev* ]]; then
  cd "$REPO/boku/jiyuu"
  dirty=false
  [[ -z "$(git status --porcelain)" ]] || dirty=true
  cat > "$bin/gh-rev" <<SCRIPT
#!/bin/sh
echo '{"commit":"$(git rev-parse HEAD)","dirty":$dirty}'
SCRIPT
else
  printf '#!/bin/sh\\necho "ud 0.1.0"\\n' > "$bin/ud"
fi
chmod +x "$bin"/*
eval "\${DURING_BUILD:-}"
`

let root: string
let home: string
let dotfiles: string
let jiyuu: string

const write = (path: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { mode })
}

const run = (command: string[], env: Record<string, string> = {}) =>
  Bun.spawnSync(command, {
    cwd: root,
    env: {
      HOME: home,
      REPO: join(root, "repo"),
      BUILD_LOG: join(root, "builds"),
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      GIT_CONFIG_GLOBAL: "/dev/null",
      ...env,
    },
  })

const git = (...args: string[]) => {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"]
  const result = run(["git", "-C", jiyuu, ...identity, ...args])
  expect(result.exitCode).toBe(0)
}

const commitAll = () => {
  git("add", "-A")
  git("commit", "-qm", "change")
}

const buildCount = () => {
  const log = join(root, "builds")
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").length - 1 : 0
}

/** Runs the real recipe and reports whether it asked Cargo for a build. */
const install = (recipe: string, env: Record<string, string> = {}) => {
  const before = buildCount()
  const justfile = join(dotfiles, "justfile")
  const { exitCode } = run(["just", "--justfile", justfile, recipe], env)
  return { ok: exitCode === 0, built: buildCount() > before }
}

const BUILT = { ok: true, built: true }
const SKIPPED = { ok: true, built: false }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "install-skip-"))
  home = join(root, "home")
  dotfiles = join(root, "repo/boku/dotfiles")
  jiyuu = join(root, "repo/boku/jiyuu")
  write(join(root, "bin/cargo"), fakeCargo, 0o755)
  for (const [tool, path] of tools) symlinkSync(path, join(root, "bin", tool))
  mkdirSync(home)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("ud-install", () => {
  const source = () => join(dotfiles, "ud/src/main.rs")
  const completions = [
    ".local/share/zsh/site-functions/_ud",
    ".local/share/bash-completion/completions/ud",
  ]

  beforeEach(() => {
    for (const file of ["justfile", "ud/source-hash.sh", "ud/migrate-fs.sh"]) {
      cpSync(join(dotfilesRoot, file), join(dotfiles, file))
    }
    for (const file of [
      "Cargo.toml",
      "Cargo.lock",
      "ud/Cargo.toml",
      "linux/zsh/ud/shell.sh",
    ]) {
      write(join(dotfiles, file), "")
    }
    write(source(), "fn main() {}\n")
    expect(install("ud-install")).toEqual(BUILT)
  })

  test("skips until a source file changes", () => {
    expect(install("ud-install")).toEqual(SKIPPED)
    appendFileSync(source(), "// edit\n")
    expect(install("ud-install")).toEqual(BUILT)
    expect(install("ud-install")).toEqual(SKIPPED)
  })

  test.each([".local/bin/ud", ...completions])("rebuilds without %s", (path) => {
    rmSync(join(home, path))
    expect(install("ud-install")).toEqual(BUILT)
    expect(existsSync(join(home, path))).toBe(true)
  })

  test.each([".local/bin/ud", ...completions])("rebuilds a replaced %s", (path) => {
    write(join(home, path), '#!/bin/sh\necho "ud 0.0.1"\n', 0o755)
    // An old timestamp, as after restoring a backup, must not hide the change.
    utimesSync(join(home, path), 0, 0)
    expect(install("ud-install")).toEqual(BUILT)
    expect(install("ud-install")).toEqual(SKIPPED)
  })

  test("rebuilds when the completion directory moves", () => {
    const XDG_DATA_HOME = join(home, "data")
    expect(install("ud-install", { XDG_DATA_HOME })).toEqual(BUILT)
    expect(install("ud-install", { XDG_DATA_HOME })).toEqual(SKIPPED)
  })

  test("rebuilds when a build script is added", () => {
    write(join(dotfiles, "ud/build.rs"), "fn main() {}\n")
    expect(install("ud-install")).toEqual(BUILT)
  })

  test("rebuilds after an edit made during a build", () => {
    appendFileSync(source(), "// first\n")
    const DURING_BUILD = `echo '// second' >> '${source()}'`
    expect(install("ud-install", { DURING_BUILD })).toEqual(BUILT)
    expect(install("ud-install")).toEqual(BUILT)
  })

  test("rebuilds when a failed install is followed by a revert", () => {
    const original = readFileSync(source(), "utf8")
    appendFileSync(source(), "// edit\n")
    const failed = install("ud-install", { DURING_BUILD: "exit 1" })
    expect(failed).toEqual({ ok: false, built: true })
    writeFileSync(source(), original)
    expect(install("ud-install")).toEqual(BUILT)
  })
})

describe("gh-rev-install", () => {
  const source = () => join(jiyuu, "gh-rev/src/main.rs")

  beforeEach(() => {
    cpSync(join(dotfilesRoot, "justfile"), join(dotfiles, "justfile"))
    for (const file of ["Cargo.toml", "Cargo.lock", "gh-rev/Cargo.toml"]) {
      write(join(jiyuu, file), "")
    }
    write(source(), "fn main() {}\n")
    git("init", "-q")
    commitAll()
    expect(install("gh-rev-install")).toEqual(BUILT)
  })

  test("skips when only other files changed", () => {
    expect(install("gh-rev-install")).toEqual(SKIPPED)
    write(join(jiyuu, "mori/notes.md"), "unrelated\n")
    commitAll()
    expect(install("gh-rev-install")).toEqual(SKIPPED)
  })

  test("rebuilds an uncommitted edit until it is committed", () => {
    appendFileSync(source(), "// edit\n")
    expect(install("gh-rev-install")).toEqual(BUILT)
    expect(install("gh-rev-install")).toEqual(BUILT)
    commitAll()
    expect(install("gh-rev-install")).toEqual(BUILT)
    expect(install("gh-rev-install")).toEqual(SKIPPED)
  })

  test("rebuilds when Cargo.lock changed", () => {
    appendFileSync(join(jiyuu, "Cargo.lock"), "# edit\n")
    commitAll()
    expect(install("gh-rev-install")).toEqual(BUILT)
  })

  test.each([
    ["is missing", undefined],
    ["prints no JSON", "#!/bin/sh\necho gh-rev 0.1.0\n"],
    [
      "names an unknown commit",
      `#!/bin/sh\necho '{"commit":"${"1".repeat(40)}","dirty":false}'\n`,
    ],
  ])("rebuilds when the installed gh-rev %s", (_, script) => {
    const bin = join(home, ".local/bin/gh-rev")
    rmSync(bin)
    if (script) write(bin, script, 0o755)
    expect(install("gh-rev-install")).toEqual(BUILT)
    expect(install("gh-rev-install")).toEqual(SKIPPED)
  })
})
