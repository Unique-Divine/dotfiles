import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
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

import {
  ensureMoshi,
  needsWork,
  parseAutoUpdate,
  parseVersion,
  planMoshi,
  releaseAsset,
  type HostState,
} from "./install"
import { moshiHookPin, type MoshiPin } from "./pin"

const pin: MoshiPin = {
  version: "9.9.9",
  sha256: { "moshi-hook_Linux_x86_64.tar.gz": "0".repeat(64) },
}

function host(overrides: Partial<HostState> = {}): HostState {
  return {
    platform: "linux",
    arch: "x64",
    systemdUser: true,
    installedVersion: "9.9.9",
    serviceActive: true,
    serviceEnabled: true,
    serviceStale: false,
    autoUpdate: "ask",
    ...overrides,
  }
}

test("a current binary with an active, enabled service needs nothing", () => {
  expect(planMoshi(pin, host())).toEqual({
    kind: "apply",
    asset: "moshi-hook_Linux_x86_64.tar.gz",
    install: false,
    serviceInstall: false,
    restart: false,
    holdUpdates: false,
  })
  expect(needsWork(planMoshi(pin, host()))).toBe(false)
})

test("a daemon still running a replaced binary is restarted", () => {
  const plan = planMoshi(pin, host({ serviceStale: true }))
  expect(plan).toMatchObject({
    install: false,
    serviceInstall: false,
    restart: true,
  })
  expect(needsWork(plan)).toBe(true)
})

test("automatic updates are held so the daemon cannot leave the pin", () => {
  expect(planMoshi(pin, host({ autoUpdate: "auto" }))).toMatchObject({
    install: false,
    holdUpdates: true,
  })
  for (const autoUpdate of ["ask", "off", null]) {
    expect(planMoshi(pin, host({ autoUpdate }))).toMatchObject({
      holdUpdates: false,
    })
  }
})

test("a missing binary is installed and its service set up", () => {
  const plan = planMoshi(
    pin,
    host({
      installedVersion: null,
      serviceActive: false,
      serviceEnabled: false,
    }),
  )
  expect(plan).toMatchObject({
    install: true,
    serviceInstall: true,
    restart: false,
  })
})

test("a different version is replaced and the running service restarted", () => {
  for (const installedVersion of ["9.9.8", "10.0.0"]) {
    expect(planMoshi(pin, host({ installedVersion }))).toMatchObject({
      install: true,
      serviceInstall: false,
      restart: true,
    })
  }
})

test("a current binary with a stopped or disabled service needs the service", () => {
  for (const overrides of [
    { serviceActive: false },
    { serviceEnabled: false },
  ]) {
    expect(planMoshi(pin, host(overrides))).toMatchObject({
      install: false,
      serviceInstall: true,
      restart: false,
    })
  }
})

test("an upgrade under a running but disabled service enables and restarts", () => {
  const plan = planMoshi(
    pin,
    host({
      installedVersion: "9.9.8",
      serviceEnabled: false,
    }),
  )
  expect(plan).toMatchObject({
    install: true,
    serviceInstall: true,
    restart: true,
  })
})

test("macOS, Windows, other CPUs, and hosts without systemd are skipped", () => {
  for (const overrides of [
    { platform: "darwin", arch: "arm64" },
    { platform: "win32" },
    { arch: "riscv64" },
    { systemdUser: false, installedVersion: null },
  ]) {
    expect(planMoshi(pin, host(overrides)).kind).toBe("skip")
  }
})

test("release assets and version output", () => {
  expect(releaseAsset("linux", "arm64")).toBe("moshi-hook_Linux_arm64.tar.gz")
  expect(releaseAsset("linux", "x64")).toBe("moshi-hook_Linux_x86_64.tar.gz")
  expect(releaseAsset("darwin", "arm64")).toBeNull()
  expect(parseVersion("moshi-hook 0.4.68\n")).toBe("0.4.68")
  expect(parseVersion("moshi-hook v0.4.68")).toBe("0.4.68")
  expect(parseVersion("")).toBeNull()
  expect(parseVersion("something else 1.2.3")).toBeNull()
  expect(
    parseAutoUpdate(
      "auto-update: auto\nnew releases: auto (default), ask, or off\n",
    ),
  ).toBe("auto")
  expect(parseAutoUpdate("unknown setting")).toBeNull()
})

test("the pin is an exact version with a hash for each Linux archive", () => {
  expect(moshiHookPin.version).toMatch(/^\d+\.\d+\.\d+$/)
  for (const arch of ["x64", "arm64"]) {
    const asset = releaseAsset("linux", arch)
    expect(moshiHookPin.sha256[asset ?? ""]).toMatch(/^[0-9a-f]{64}$/)
  }
})

// The rest runs the real script against a fake release served from a file://
// CDN, a fake systemctl, and an empty HOME. Nothing reaches the network.
const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  )
})

// Stands in for moshi-hook: reports a version and its auto-update setting,
// which starts at the vendor default, and records every other call.
// `service install` marks the unit active and enabled like the real one.
const fakeHook = (version: string) => `#!/bin/sh
if [ "$1" = version ]; then echo "moshi-hook ${version}"; exit 0; fi
if [ "$*" = "set auto-update" ]; then
  echo "auto-update: $(cat "$HOME/auto-update" 2>/dev/null || echo auto)"
  echo "new releases: auto (default), ask (report them), or off"
  exit 0
fi
echo "moshi-hook $*" >> "$HOME/calls.log"
if [ "$1 $2" = "set auto-update" ]; then echo "$3" > "$HOME/auto-update"; fi
if [ "$1 $2" = "service install" ]; then echo "active enabled" > "$HOME/unit"; fi
`

const fakeSystemctl = `#!/bin/sh
state="$(cat "$HOME/unit" 2>/dev/null || true)"
case "$*" in
  "--user show-environment") [ ! -e "$HOME/no-systemd" ] ;;
  "--user is-active --quiet moshi-hook.service")
    case "$state" in *active*) exit 0 ;; *) exit 3 ;; esac ;;
  "--user show -p MainPID --value moshi-hook.service") echo 0 ;;
  "--user is-enabled --quiet moshi-hook.service")
    case "$state" in *enabled*) exit 0 ;; *) exit 1 ;; esac ;;
  *) echo "systemctl $*" >> "$HOME/calls.log" ;;
esac
`

interface Fixture {
  home: string
  bin: string
  pin: MoshiPin
  env: Record<string, string>
  lines: string[]
}

async function fixture(releaseVersion = "9.9.9"): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "moshi-install-"))
  roots.push(home)
  const tools = join(home, "tools")
  const asset = releaseAsset("linux", process.arch) ?? ""
  const release = join(home, "cdn/hook/v9.9.9")
  const payload = join(home, "payload")
  await Promise.all(
    [tools, release, payload].map((p) => mkdir(p, { recursive: true })),
  )
  await writeFile(join(tools, "systemctl"), fakeSystemctl, { mode: 0o755 })
  await writeFile(join(payload, "moshi-hook"), fakeHook(releaseVersion), {
    mode: 0o755,
  })
  await writeFile(join(payload, "README.md"), "not installed\n")
  const archive = join(release, asset)
  const tar = Bun.spawnSync([
    "tar",
    "-czf",
    archive,
    "-C",
    payload,
    "README.md",
    "moshi-hook",
  ])
  expect(tar.exitCode).toBe(0)
  const sha = createHash("sha256")
    .update(await readFile(archive))
    .digest("hex")
  return {
    home,
    bin: join(home, ".local/bin"),
    pin: { version: "9.9.9", sha256: { [asset]: sha } },
    env: {
      HOME: home,
      PATH: `${tools}:/usr/bin:/bin`,
      MOSHI_HOOK_CDN: `file://${join(home, "cdn")}`,
    },
    lines: [],
  }
}

const run = (f: Fixture, mode: "--check" | "--run", platform = "linux") =>
  ensureMoshi(mode, {
    pin: f.pin,
    env: f.env,
    platform,
    log: (line) => f.lines.push(line),
  })

const calls = async (f: Fixture) => {
  const file = Bun.file(join(f.home, "calls.log"))
  return (await file.exists()) ? (await file.text()).trim().split("\n") : []
}

const linux = process.platform === "linux"

test.skipIf(!linux)(
  "--run installs a missing moshi-hook and its service",
  async () => {
    const f = await fixture()
    expect(await run(f, "--check")).toBe(1)
    expect(await Bun.file(join(f.bin, "moshi-hook")).exists()).toBe(false)
    expect(await run(f, "--run")).toBe(0)
    expect(await readFile(join(f.bin, "moshi-hook"), "utf8")).toBe(
      fakeHook("9.9.9"),
    )
    expect(await readlink(join(f.bin, "moshi"))).toBe("moshi-hook")
    expect(await Bun.file(join(f.bin, "README.md")).exists()).toBe(false)
    // Updates are held before the daemon first starts. Nothing pairs the
    // host or writes agent hook configs.
    const expected = [
      "moshi-hook set auto-update ask",
      "moshi-hook service install",
    ]
    expect(await calls(f)).toEqual(expected)
    // A second run finds nothing to do and downloads nothing.
    await rm(join(f.home, "cdn"), { recursive: true })
    expect(await run(f, "--check")).toBe(0)
    expect(await run(f, "--run")).toBe(0)
    expect(await calls(f)).toEqual(expected)
  },
)

test.skipIf(!linux)(
  "--run replaces another version and restarts the service",
  async () => {
    const f = await fixture()
    await mkdir(f.bin, { recursive: true })
    await writeFile(join(f.bin, "moshi-hook"), fakeHook("9.9.8"), {
      mode: 0o755,
    })
    await writeFile(join(f.home, "unit"), "active enabled\n")
    await writeFile(join(f.home, "auto-update"), "off\n")
    // A `moshi` that is not ours, here a link to another tool, is kept.
    await symlink("/usr/bin/true", join(f.bin, "moshi"))
    expect(await run(f, "--run")).toBe(0)
    expect(await readFile(join(f.bin, "moshi-hook"), "utf8")).toBe(
      fakeHook("9.9.9"),
    )
    expect(await readlink(join(f.bin, "moshi"))).toBe("/usr/bin/true")
    // The operator's `off` is kept: only `auto` is changed.
    expect(await calls(f)).toEqual([
      "systemctl --user restart moshi-hook.service",
    ])
  },
)

test.skipIf(!linux)(
  "--run starts the service of a current moshi-hook",
  async () => {
    const f = await fixture()
    await mkdir(f.bin, { recursive: true })
    await writeFile(join(f.bin, "moshi-hook"), fakeHook("9.9.9"), {
      mode: 0o755,
    })
    await rm(join(f.home, "cdn"), { recursive: true })
    expect(await run(f, "--run")).toBe(0)
    expect(await readlink(join(f.bin, "moshi"))).toBe("moshi-hook")
    expect(await calls(f)).toEqual([
      "moshi-hook set auto-update ask",
      "moshi-hook service install",
    ])
  },
)

test.skipIf(!linux)(
  "a wrong hash or wrong version leaves the old binary",
  async () => {
    const badHash = await fixture()
    const asset = Object.keys(badHash.pin.sha256)[0]
    badHash.pin.sha256[asset] = "0".repeat(64)
    const wrongVersion = await fixture("9.9.7")
    for (const [f, message] of [
      [badHash, "SHA-256 mismatch"],
      [wrongVersion, "reports version 9.9.7"],
    ] as const) {
      await mkdir(f.bin, { recursive: true })
      await writeFile(join(f.bin, "moshi-hook"), fakeHook("9.9.8"), {
        mode: 0o755,
      })
      await writeFile(join(f.home, "unit"), "active enabled\n")
      await expect(run(f, "--run")).rejects.toThrow(message)
      expect(await readFile(join(f.bin, "moshi-hook"), "utf8")).toBe(
        fakeHook("9.9.8"),
      )
      expect(await calls(f)).toEqual([])
      expect(
        await Array.fromAsync(
          new Bun.Glob(".moshi-hook-*").scan({
            cwd: f.bin,
            dot: true,
            onlyFiles: false,
          }),
        ),
      ).toEqual([])
    }
  },
)

test.skipIf(!linux)(
  "macOS and hosts without systemd change nothing",
  async () => {
    const mac = await fixture()
    expect(await run(mac, "--run", "darwin")).toBe(0)
    const bare = await fixture()
    await writeFile(join(bare.home, "no-systemd"), "")
    expect(await run(bare, "--run")).toBe(0)
    for (const f of [mac, bare]) {
      expect(f.lines.join("\n")).toContain("skipped")
      expect(await Bun.file(join(f.bin, "moshi-hook")).exists()).toBe(false)
      expect(await calls(f)).toEqual([])
    }
  },
)
