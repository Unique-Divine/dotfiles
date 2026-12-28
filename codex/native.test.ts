import { afterEach, expect, test } from "bun:test"
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const roots: string[] = []
const script = join(import.meta.dir, "native.sh")

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  )
})

/** An empty HOME and a fake installer reachable through a file:// URL. */
async function fixture(installer: string) {
  const home = await mkdtemp(join(tmpdir(), "codex-native-"))
  roots.push(home)
  const bin = join(home, ".local/bin")
  await mkdir(bin, { recursive: true })
  const installerPath = join(home, "install.sh")
  await writeFile(installerPath, installer)
  return { home, bin, url: `file://${installerPath}` }
}

// Mirrors the standalone install's command symlink and companion layout.
const workingInstaller = `
package="$HOME/.codex/packages/standalone/current"
mkdir -p "$package/bin" "$package/codex-path" "$package/codex-resources"
printf '#!/bin/sh\\necho "codex-cli 9.9.9"\\n' > "$package/bin/codex"
touch "$package/bin/codex-code-mode-host" "$package/bin/codex-exec-server"
touch "$package/codex-path/rg" "$package/codex-resources/bwrap"
printf '{"execServer":"bin/codex-exec-server"}\\n' > "$package/codex-package.json"
chmod +x "$package/bin/"* "$package/codex-path/rg" "$package/codex-resources/bwrap"
ln -sfn "$package/bin/codex" "$HOME/.local/bin/codex"
echo "noninteractive=$CODEX_NON_INTERACTIVE" > "$HOME/installer.log"
`

async function run(
  f: { home: string; bin: string; url: string },
  mode: string,
  path = `${f.bin}:/usr/bin:/bin`,
) {
  const proc = Bun.spawn(["bash", script, mode], {
    env: {
      HOME: f.home,
      PATH: path,
      CODEX_INSTALL_URL: f.url,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [code, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ])
  return { code, stderr }
}

test("--run installs a missing codex with the installer, non-interactively", async () => {
  const f = await fixture(workingInstaller)
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
  expect(await readFile(join(f.home, "installer.log"), "utf8")).toBe(
    "noninteractive=1\n",
  )
  expect(await run(f, "--check")).toEqual({ code: 0, stderr: "" })
})

test("--run leaves a working codex alone", async () => {
  const f = await fixture('echo ran > "$HOME/installer.log"\n')
  await writeFile(join(f.bin, "codex"), "#!/bin/sh\necho codex-cli 1.0.0\n", {
    mode: 0o755,
  })
  await writeFile(join(f.bin, "codex-code-mode-host"), "", { mode: 0o755 })
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
  expect(await Bun.file(join(f.home, "installer.log")).exists()).toBe(false)
})

test("--check requires Codex on PATH even when --run can install it", async () => {
  const f = await fixture(workingInstaller)
  const pathWithoutLauncher = "/usr/bin:/bin"
  expect(await run(f, "--run", pathWithoutLauncher)).toEqual({
    code: 0,
    stderr: "",
  })
  const hidden = await run(f, "--check", pathWithoutLauncher)
  expect(hidden.code).toBe(1)
  expect(hidden.stderr).toContain("PATH")
  expect(await run(f, "--check")).toEqual({ code: 0, stderr: "" })
})

test("--check skips Omarchy's account dispatcher", async () => {
  const f = await fixture(workingInstaller)
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
  const dispatchers = join(f.home, ".local/state/omarchy/agent-accounts/bin")
  await mkdir(dispatchers, { recursive: true })
  await writeFile(join(dispatchers, "codex"), "#!/bin/sh\nexit 1\n", {
    mode: 0o755,
  })
  expect(
    await run(f, "--check", `${dispatchers}:${f.bin}:/usr/bin:/bin`),
  ).toEqual({ code: 0, stderr: "" })
})

test("--check names another Codex that PATH selects first", async () => {
  const f = await fixture(workingInstaller)
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
  const other = join(f.home, "other")
  await mkdir(other)
  await writeFile(join(other, "codex"), "#!/bin/sh\necho codex-cli 1.0.0\n", {
    mode: 0o755,
  })
  const r = await run(f, "--check", `${other}:${f.bin}:/usr/bin:/bin`)
  expect(r.code).toBe(1)
  expect(r.stderr).toContain(join(other, "codex"))
})

test("--check rejects a bare Codex binary and --run repairs it", async () => {
  const f = await fixture(workingInstaller)
  await writeFile(join(f.bin, "codex"), "#!/bin/sh\necho codex-cli 1.0.0\n", {
    mode: 0o755,
  })
  expect((await run(f, "--check")).code).toBe(1)
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
})

test("--check requires the package's declared exec server", async () => {
  const f = await fixture(workingInstaller)
  expect(await run(f, "--run")).toEqual({ code: 0, stderr: "" })
  const bin = join(f.home, ".codex/packages/standalone/current/bin")
  await rm(join(bin, "codex-exec-server"))
  expect((await run(f, "--check")).code).toBe(1)
  await symlink("codex-code-mode-host", join(bin, "codex-exec-server"))
  expect(await run(f, "--check")).toEqual({ code: 0, stderr: "" })
})

test("--check requires the standalone manifest and bundled tools", async () => {
  const f = await fixture(workingInstaller)
  const packageDir = join(f.home, ".codex/packages/standalone/current")
  const files = ["codex-package.json", "codex-path/rg"]
  if (process.platform === "linux") files.push("codex-resources/bwrap")
  for (const file of files) {
    expect((await run(f, "--run")).code).toBe(0)
    await rm(join(packageDir, file))
    expect((await run(f, "--check")).code).toBe(1)
    await mkdir(join(packageDir, file))
    expect((await run(f, "--check")).code).toBe(1)
    await rm(join(packageDir, file), { recursive: true })
  }
})

test("--check reports a missing codex without installing", async () => {
  const f = await fixture(workingInstaller)
  const r = await run(f, "--check")
  expect(r.code).toBe(1)
  expect(r.stderr).toContain("just codex-install")
  expect(await Bun.file(join(f.bin, "codex")).exists()).toBe(false)
})

test("--run fails with a repair hint when the installer leaves no codex", async () => {
  const f = await fixture("exit 0\n")
  const r = await run(f, "--run")
  expect(r.code).toBe(1)
  expect(r.stderr).toContain("just codex-install")
})
