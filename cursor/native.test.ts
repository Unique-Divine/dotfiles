import { afterEach, expect, test } from "bun:test"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const roots: string[] = []
const script = join(import.meta.dir, "native.sh")
const agent = `#!/bin/sh
test -z "\${CURSOR_API_KEY:-}\${CURSOR_CONFIG_DIR:-}\${XDG_CONFIG_HOME:-}" || exit 10
case "$1" in
  --help) echo 'Start the Cursor Agent' ;;
  --version) touch "$HOME/probed"; echo '0.0.1' ;;
  *) exit 2 ;;
esac
`

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  )
})

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "cursor-native-"))
  roots.push(home)
  const bin = join(home, ".local/bin")
  const tools = join(home, "tools")
  const version = join(home, ".local/share/cursor-agent/versions/fixture")
  await mkdir(bin, { recursive: true })
  await mkdir(tools)

  const installer = `#!/bin/bash
set -eu
[[ -z "\${CURSOR_API_KEY:-}" && -n "$CURSOR_CONFIG_DIR" && "$CURSOR_CONFIG_DIR" != "$HOME/.cursor" ]]
version="$HOME/.local/share/cursor-agent/versions/fixture"
mkdir -p "$version"
cat > "$version/cursor-agent" <<'AGENT'
${agent.trimEnd()}
AGENT
chmod +x "$version/cursor-agent"
ln -sfn "$version/cursor-agent" "$HOME/.local/bin/agent"
ln -sfn "$version/cursor-agent" "$HOME/.local/bin/cursor-agent"
touch "$HOME/installed"
`
  await writeFile(
    join(tools, "curl"),
    `#!/bin/bash
set -eu
[[ "$*" == '-fsSL https://example.test/cursor-install' ]]
cat <<'INSTALLER'
${installer.trimEnd()}
INSTALLER
`,
    { mode: 0o755 },
  )

  const target = join(version, "cursor-agent")
  async function installFixture(name: string) {
    await mkdir(version, { recursive: true })
    await writeFile(target, agent, { mode: 0o755 })
    await symlink(target, join(bin, name))
  }

  return { home, bin, tools, target, installFixture }
}

async function run(
  f: Awaited<ReturnType<typeof fixture>>,
  mode: string,
  withLocalBin = true,
) {
  const proc = Bun.spawn(["bash", script, mode], {
    env: {
      HOME: f.home,
      PATH: [
        f.tools,
        ...(withLocalBin ? [f.bin] : []),
        "/usr/bin",
        "/bin",
      ].join(":"),
      CURSOR_INSTALL_URL: "https://example.test/cursor-install",
      CURSOR_API_KEY: "fixture",
      CURSOR_CONFIG_DIR: join(f.home, ".cursor"),
      XDG_CONFIG_HOME: join(f.home, ".config"),
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { code, stdout, stderr }
}

test.each(["agent", "cursor-agent"])(
  "preserves a working %s without credentials",
  async (name) => {
    const f = await fixture()
    await f.installFixture(name)
    expect(await run(f, "--check")).toEqual({
      code: 0,
      stdout: join(f.bin, name) + "\n",
      stderr: "",
    })
    expect(await run(f, "--run")).toEqual({ code: 0, stdout: "", stderr: "" })
    expect(await readlink(join(f.bin, name))).toBe(f.target)
    expect(await Bun.file(join(f.home, "installed")).exists()).toBe(false)
    expect(await Bun.file(join(f.home, "probed")).exists()).toBe(false)
  },
)

test.each(["agent", "cursor-agent"])(
  "rejects unrelated %s with a version",
  async (name) => {
    const f = await fixture()
    await writeFile(join(f.tools, name), "#!/bin/sh\necho unrelated\n", {
      mode: 0o755,
    })
    const result = await run(f, "--check")
    expect(result.code).toBe(1)
    expect(result.stdout).toBe("")
    expect(result.stderr).toContain("just cursor-install")
    expect(result.stderr).not.toContain("unrelated")
    expect(await Bun.file(join(f.home, "installed")).exists()).toBe(false)
  },
)

test("keeps a working cursor-agent when an unrelated agent is earlier on PATH", async () => {
  const f = await fixture()
  await f.installFixture("cursor-agent")
  await writeFile(join(f.tools, "agent"), "#!/bin/sh\necho unrelated\n", {
    mode: 0o755,
  })
  expect(await run(f, "--check")).toEqual({
    code: 0,
    stdout: join(f.bin, "cursor-agent") + "\n",
    stderr: "",
  })
  expect(await run(f, "--run")).toEqual({ code: 0, stdout: "", stderr: "" })
  expect(await Bun.file(join(f.home, "installed")).exists()).toBe(false)
})

test("installs into the vendor paths and verifies the CLI", async () => {
  const f = await fixture()
  expect(await run(f, "--run")).toEqual({ code: 0, stdout: "", stderr: "" })
  expect(await Bun.file(join(f.home, "installed")).exists()).toBe(true)
  expect(await Bun.file(join(f.home, "probed")).exists()).toBe(false)
  expect(await readlink(join(f.bin, "agent"))).toBe(f.target)
  expect(await readlink(join(f.bin, "cursor-agent"))).toBe(f.target)
  expect(await run(f, "--check")).toEqual({
    code: 0,
    stdout: join(f.bin, "agent") + "\n",
    stderr: "",
  })
})

test.each(["file", "link"])(
  "refuses to overwrite an unexpected local %s",
  async (kind) => {
    const f = await fixture()
    const local = join(f.bin, "agent")
    if (kind === "file") await writeFile(local, "keep me")
    else await symlink(join(f.home, "unrelated"), local)
    const result = await run(f, "--run")
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("Unexpected Cursor command")
    expect(await Bun.file(join(f.home, "installed")).exists()).toBe(false)
    if (kind === "file") expect(await readFile(local, "utf8")).toBe("keep me")
    else expect((await lstat(local)).isSymbolicLink()).toBe(true)
  },
)

test("repairs a broken vendor link", async () => {
  const f = await fixture()
  await symlink(f.target, join(f.bin, "cursor-agent"))
  expect(await run(f, "--run")).toEqual({ code: 0, stdout: "", stderr: "" })
  expect(await Bun.file(join(f.home, "installed")).exists()).toBe(true)
})

test("an installed CLI off PATH gives a repair hint without reinstalling", async () => {
  const f = await fixture()
  await f.installFixture("cursor-agent")
  const result = await run(f, "--run", false)
  expect(result.code).toBe(1)
  expect(result.stderr).toContain("check ~/.local/bin on PATH")
  expect(await Bun.file(join(f.home, "installed")).exists()).toBe(false)
})
