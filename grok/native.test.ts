import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const roots: string[] = []
const script = join(import.meta.dir, "native.sh")

afterEach(async () => {
  for (const home of roots.splice(0)) await rm(home, { recursive: true, force: true })
})

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "grok-native-"))
  roots.push(home)
  const bin = join(home, ".local/bin")
  const dir = join(home, ".local/share/grok-yolo")
  await mkdir(bin, { recursive: true })
  await mkdir(dir, { recursive: true })
  const fork = join(dir, "grok")
  await writeFile(fork, `#!/bin/sh
if [ "$1" = --version ]; then
  [ "$GROK_HOME" = "$HOME/.grok-yolo" ] || exit 1
  echo 'grok 1.0.45 (3d59666b541a) [stable]'
  exit
fi
printf '%s\\n' "$GROK_HOME" "$GROK_DISABLE_AUTOUPDATER" "$@"
`, { mode: 0o755 })
  const run = (args: string[], env = {}) => Bun.spawnSync(args, {
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...env },
  })
  const install = () => run(["bash", script, "--run"]).exitCode
  const check = () => run(["bash", script, "--check"]).exitCode
  return { home, bin, fork, run, install, check }
}

test("replace a stock link, keep the profile, and reuse the pinned fork", async () => {
  const { home, bin, install, check, run } = await fixture()
  const old = join(home, ".grok")
  await mkdir(old)
  await writeFile(join(old, "config.toml"), "kept")
  await symlink("/bin/true", join(bin, "grok"))
  expect(check()).toBe(1)
  expect(install()).toBe(0)
  expect(install()).toBe(0)
  expect(check()).toBe(0)
  expect(await readFile(join(old, "config.toml"), "utf8")).toBe("kept")
  for (const tool of ["grok", "grok-yolo"]) {
    expect(run([tool, "login"]).stdout.toString().trim().split("\n")).toEqual([
      join(home, ".grok-yolo"), "1", "login", "--device-auth",
    ])
    expect(run([tool, "one argument", "two"], { GROK_HOME: home }).stdout.toString())
      .toBe(`${home}\n1\none argument\ntwo\n`)
  }
})

test("reject a shadowing shim and a different fork revision", async () => {
  const { home, bin, fork, run, install, check } = await fixture()
  expect(install()).toBe(0)
  await symlink("/bin/true", join(home, "grok"))
  expect(run(["bash", script, "--check"], { PATH: `${home}:${bin}:/usr/bin:/bin` }).exitCode).toBe(1)
  await writeFile(fork, "#!/bin/sh\necho 'grok 1.0.45 (wrong)'\n")
  expect(check()).toBe(1)
})

test("migration preserves local launchers and existing backups", async () => {
  const { bin, install, check } = await fixture()
  const path = join(bin, "grok")
  await writeFile(path, "custom")
  await writeFile(path + ".~1~", "older")
  expect(install()).toBe(0)
  expect(install()).toBe(0)
  expect(check()).toBe(0)
  expect(await readFile(path + ".~1~", "utf8")).toBe("older")
  expect(await readFile(path + ".~2~", "utf8")).toBe("custom")
  expect(await Bun.file(path + ".~3~").exists()).toBe(false)
})

test("a failed build leaves the old command intact", async () => {
  const { bin, fork, install } = await fixture()
  await rm(fork)
  await symlink("/bin/false", join(bin, "git"))
  await symlink("/bin/true", join(bin, "grok"))
  expect(install()).not.toBe(0)
  expect(await readlink(join(bin, "grok"))).toBe("/bin/true")
})

test("remove only the old mise pin and unlink the old alias", async () => {
  const { home, bin, install, check } = await fixture()
  const tools = join(home, ".local/share/mise/installs/grok")
  const target = join(home, ".local/share/grok-yolo/mise")
  await mkdir(join(tools, "1.0.77"), { recursive: true })
  await mkdir(target)
  await symlink(target, join(tools, "yolo"))
  await writeFile(join(bin, "mise"), `#!/bin/sh
echo "$*" >> "$HOME/mise.log"
`, { mode: 0o755 })
  expect(install()).toBe(0)
  expect(check()).toBe(0)
  expect(await readFile(join(home, "mise.log"), "utf8")).toBe("uninstall grok@1.0.77\nreshim\n")
  await mkdir(join(target, "still-present"))
  await symlink(target, join(tools, "yolo"))
})

test("build for generic ARM64 and validate the binary before replacing it", async () => {
  const { bin, fork, install, check } = await fixture()
  const candidate = await readFile(fork)
  await writeFile(fork, "#!/bin/sh\necho old\n")
  await writeFile(join(bin, "candidate"), candidate)
  for (const [tool, script] of Object.entries({
    git: "exit 0",
    uname: "echo Linux aarch64",
    cargo: `case "$RUSTFLAGS" in
  *target-cpu=generic*) ;;
  *) exit 1 ;;
esac
mkdir -p target/release
install -m755 "$HOME/.local/bin/candidate" target/release/xai-grok-pager`,
  })) {
    await writeFile(join(bin, tool), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  }
  expect(install()).toBe(0)
  expect(check()).toBe(0)
})
