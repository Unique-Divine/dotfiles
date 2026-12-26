import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  ASSETS,
  getRelease,
  installRelease,
  normalizeVersion,
  parseArgs,
  platformAsset,
  verify,
} from "./install"
import { candidateVersion, validateTag, writeMetadata } from "./publish"

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  )
})
async function temp() {
  const p = await mkdtemp(join(tmpdir(), "herdr-test-"))
  roots.push(p)
  return p
}
const asset = "herdr-linux-x86_64"
function versionScript(version: string): string {
  return `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "herdr ${version}"; fi\n`
}
const binary = versionScript("0.9.4")
function fixture(version = "0.9.4", name = asset): Record<string, string> {
  const executable = versionScript(version)
  const hash = createHash("sha256").update(executable).digest("hex")
  return {
    [name]: executable,
    "checksums.txt": `${hash}  ${name}\n`,
    "release-metadata.json": JSON.stringify({
      version,
      tag: `herdr-ud/v${version}`,
      commit: "a".repeat(40),
      assets: { [name]: hash },
    }),
  }
}
async function server(files: Record<string, string>) {
  let requests = 0
  const http = Bun.serve({
    port: 0,
    fetch(request) {
      requests++
      const content = files[new URL(request.url).pathname.slice(1)]
      return new Response(content ?? "missing", {
        status: content === undefined ? 404 : 200,
      })
    },
  })
  const download = async (_tag: string, _asset: string, dir: string) => {
    for (const name of [asset, "checksums.txt", "release-metadata.json"]) {
      const response = await fetch(new URL(name, http.url))
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      await writeFile(
        join(dir, name),
        new Uint8Array(await response.arrayBuffer()),
      )
    }
  }
  return { http, download, requests: () => requests }
}
test("versions, flags and source compatibility", () => {
  for (const v of ["0.9.4", "v0.9.4", "herdr-ud/v0.9.4"])
    expect(normalizeVersion(v)).toBe("0.9.4")
  expect(parseArgs([])).toEqual({ mode: "source" })
  expect(parseArgs(["--ver", "source"])).toEqual({ mode: "source" })
  expect(parseArgs(["--get", "v0.9.4"])).toEqual({
    mode: "get",
    version: "0.9.4",
  })
  expect(parseArgs(["--ver", "0.9.4"])).toEqual({
    mode: "install",
    version: "0.9.4",
  })
  for (const args of [
    ["--get"],
    ["--get", "source"],
    ["--ver", "0.9.4", "--get", "0.9.4"],
    ["--ver", "../0.9.4"],
  ])
    expect(() => parseArgs(args)).toThrow()
})
test("platform selection", () => {
  for (const os of ["linux", "darwin"] as const)
    for (const arch of ["x64", "arm64"] as const) {
      expect(platformAsset(os, arch)).toBe(
        `herdr-${os === "darwin" ? "macos" : os}-${arch === "x64" ? "x86_64" : "aarch64"}`,
      )
    }
  expect(() => platformAsset("win32", "x64")).toThrow()
  expect(() => platformAsset("linux", "ia32")).toThrow()
})
test("managed sync replaces stale or foreign files without reinstalling a match", async () => {
  const root = await temp()
  const { version } = parseArgs(["--sync"])
  if (!version) throw new Error("Managed sync must select a release")
  const asset = platformAsset()
  const cacheRoot = join(root, "cache")
  const release = join(cacheRoot, "herdr-ud", version, asset)
  const managedBin = join(root, ".local/bin")
  const destination = join(managedBin, "herdr")
  const shadowBin = join(root, "shadow")
  const shadow = join(shadowBin, "herdr")
  await mkdir(release, { recursive: true })
  await mkdir(managedBin, { recursive: true })
  await mkdir(shadowBin)
  for (const [name, content] of Object.entries(fixture(version, asset)))
    await writeFile(join(release, name), content)

  const script = fileURLToPath(new URL("./install.ts", import.meta.url))
  const invoke = (mode: string, path = managedBin) =>
    Bun.spawnSync([process.execPath, script, mode], {
      env: {
        HOME: root,
        PATH: `${path}:/usr/bin:/bin`,
        XDG_CACHE_HOME: cacheRoot,
      },
    })
  for (const existing of [
    null,
    versionScript("0.9.8"),
    `${versionScript(version)}# same version from a different build\n`,
  ]) {
    if (existing !== null) {
      await writeFile(destination, existing, { mode: 0o755 })
    }
    const missingOrStale = invoke("--check")
    expect(missingOrStale.exitCode).toBe(1)
    expect(missingOrStale.stderr.toString()).toContain("Run just sync")
    expect(invoke("--sync").exitCode).toBe(0)
    expect(await readFile(destination, "utf8")).toBe(versionScript(version))
  }
  const installed = await stat(destination)
  expect(invoke("--sync").exitCode).toBe(0)
  expect((await stat(destination)).ino).toBe(installed.ino)
  expect(invoke("--check").exitCode).toBe(0)

  await writeFile(shadow, versionScript("0.9.6"), { mode: 0o755 })
  for (const mode of ["--check", "--sync"]) {
    const shadowed = invoke(mode, `${shadowBin}:${managedBin}`)
    expect(shadowed.exitCode).toBe(1)
    expect(shadowed.stderr.toString()).toContain(`PATH selects ${shadow}`)
  }
  expect(await readFile(shadow, "utf8")).toBe(versionScript("0.9.6"))

  await rm(release, { recursive: true })
  const noCache = invoke("--check")
  expect(noCache.exitCode).toBe(1)
  expect(noCache.stderr.toString()).toContain("release cache unavailable")
})
test("HTTP download, cache reuse, repair, atomic installation", async () => {
  const root = await temp()
  const s = await server(fixture())
  try {
    const path = await getRelease("0.9.4", asset, root, s.download)
    expect(await readFile(path, "utf8")).toBe(binary)
    await getRelease("0.9.4", asset, root, s.download)
    expect(s.requests()).toBe(3)
    await writeFile(path, "damaged")
    await getRelease("0.9.4", asset, root, s.download)
    expect(s.requests()).toBe(6)
    const destination = join(root, "bin/herdr")
    await installRelease(path, destination, "0.9.4")
    await writeFile(path, '#!/bin/sh\necho "herdr 0.9.3"\n')
    await expect(installRelease(path, destination, "0.9.4")).rejects.toThrow(
      "Unexpected binary version",
    )
    expect(await readFile(destination, "utf8")).toBe(binary)
  } finally {
    s.http.stop(true)
  }
})
test("tampered download and missing assets fail without a usable cache", async () => {
  const root = await temp()
  const files = fixture()
  files[asset] = "tampered"
  const s = await server(files)
  try {
    await expect(getRelease("0.9.4", asset, root, s.download)).rejects.toThrow(
      "checksum",
    )
    await expect(
      verify(join(root, "0.9.4", asset), "0.9.4", asset),
    ).rejects.toThrow()
    delete (files as Partial<typeof files>)[asset]
    await expect(getRelease("0.9.4", asset, root, s.download)).rejects.toThrow(
      "HTTP 404",
    )
  } finally {
    s.http.stop(true)
  }
})
test("metadata and checksum manifest agree", async () => {
  const root = await temp()
  for (const [name, content] of Object.entries(fixture()))
    await writeFile(join(root, name), content)
  await expect(verify(root, "0.9.3", asset)).rejects.toThrow("metadata")
  await writeFile(join(root, "checksums.txt"), "")
  await expect(verify(root, "0.9.4", asset)).rejects.toThrow("manifest")
})
test("Cargo validation and complete metadata", async () => {
  const root = await temp()
  await mkdir(join(root, "herdr"))
  await writeFile(
    join(root, "herdr/Cargo.toml"),
    '[package]\nname = "herdr"\nversion = "0.9.4"\n',
  )
  await writeFile(
    join(root, "herdr/Cargo.lock"),
    '[[package]]\nname = "herdr"\nversion = "0.9.4"\n',
  )
  expect(await validateTag("herdr-ud/v0.9.4", root)).toBe("0.9.4")
  expect(await candidateVersion(root)).toBe("0.9.4")
  await expect(validateTag("herdr-ud/v0.9.3", root)).rejects.toThrow("match")
  await expect(validateTag("v0.9.4", root)).rejects.toThrow("Tag must")
  await writeFile(
    join(root, "herdr/Cargo.lock"),
    '[[package]]\nname = "herdr"\nversion = "0.9.3"\n',
  )
  await expect(validateTag("herdr-ud/v0.9.4", root)).rejects.toThrow("match")
  await expect(candidateVersion(root)).rejects.toThrow("match")
  for (const name of ASSETS) await writeFile(join(root, name), name)
  await writeMetadata(root, "herdr-ud/v0.9.4", "b".repeat(40), "v0.9.3")
  const m = JSON.parse(
    await readFile(join(root, "release-metadata.json"), "utf8"),
  )
  expect(Object.keys(m.assets)).toEqual(ASSETS)
  expect(m.upstream).toBe("v0.9.3")
  await rm(join(root, ASSETS[0]!))
  await expect(
    writeMetadata(root, "herdr-ud/v0.9.4", "b".repeat(40), "v0.9.3"),
  ).rejects.toThrow()
})
test("prepare CLI records the candidate commit without publishing", async () => {
  const root = await temp()
  for (const name of ASSETS) await writeFile(join(root, name), name)
  const tools = join(root, "bin")
  await mkdir(tools)
  await writeFile(join(tools, "gh"), "#!/bin/sh\nexit 77\n", { mode: 0o755 })
  const version = await candidateVersion()
  const child = Bun.spawn(
    [
      "bun",
      "run",
      "herdr-release/publish.ts",
      "prepare",
      `herdr-ud/v${version}`,
      root,
    ],
    {
      env: { ...process.env, PATH: `${tools}:${process.env.PATH}` },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const stderr = await new Response(child.stderr).text()
  expect(await child.exited, stderr).toBe(0)
  const metadata = JSON.parse(
    await readFile(join(root, "release-metadata.json"), "utf8"),
  )
  expect(metadata.version).toBe(version)
  const commit = Bun.spawnSync(["git", "rev-parse", "HEAD"])
  expect(commit.exitCode).toBe(0)
  expect(metadata.commit).toBe(commit.stdout.toString().trim())
  expect(Object.keys(metadata.assets)).toEqual(ASSETS)
  await verify(root, version, asset)
  const body = await readFile(join(root, "build-info.md"), "utf8")
  expect(body).toContain(metadata.commit)
  const note = Bun.file(new URL(`./notes/${version}.md`, import.meta.url))
  if (await note.exists()) expect(body).toContain((await note.text()).trim())
})
test("source install lets Cargo select the Ghostty library", () => {
  const result = Bun.spawnSync(["just", "--dry-run", "herdr-install-source"])
  expect(result.exitCode).toBe(0)
  const recipe = result.stdout.toString() + result.stderr.toString()
  expect(recipe).toContain("cargo install --path herdr --locked")
  expect(recipe).not.toMatch(/zig|LIBGHOSTTY_VT_SOURCE/i)
})

test("just forwards flags", async () => {
  for (const args of [
    [],
    ["--ver", "source"],
    ["--get", "0.9.4"],
    ["--check"],
    ["--sync"],
  ]) {
    const p = Bun.spawn(["just", "--dry-run", "herdr-install", ...args], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const output = await new Response(p.stderr).text()
    expect(await p.exited).toBe(0)
    expect(output).toContain(
      `bun run herdr-release/install.ts ${args.join(" ")}`.trim(),
    )
  }
})

test("draft retries and uploaded digest checks", async () => {
  const { checkUploadedAssets, requireUnpublished } = await import("./publish")
  const { digest } = await import("./install")
  expect(() => requireUnpublished()).not.toThrow()
  expect(() => requireUnpublished({ draft: true })).not.toThrow()
  expect(() => requireUnpublished({ draft: false })).toThrow("published")
  const root = await temp()
  for (const name of ASSETS) await writeFile(join(root, name), name)
  await writeMetadata(root, "herdr-ud/v0.9.4", "b".repeat(40), "v0.9.3")
  const uploaded = await Promise.all(
    [...ASSETS, "checksums.txt", "release-metadata.json", "build-info.md"].map(
      async (name) => ({
        name,
        digest: `sha256:${await digest(join(root, name))}`,
      }),
    ),
  )
  await checkUploadedAssets(root, uploaded)
  uploaded[0]!.digest = "sha256:wrong"
  await expect(checkUploadedAssets(root, uploaded)).rejects.toThrow(
    "mismatched",
  )
  await expect(checkUploadedAssets(root, [])).rejects.toThrow("Missing")
})
test("native release checks prepare all five assets while only tag pushes publish", async () => {
  const yaml = (Bun as typeof Bun & { YAML: { parse(input: string): unknown } })
    .YAML
  const workflow = yaml.parse(
    await readFile(".github/workflows/ci.yml", "utf8"),
  ) as any
  expect(workflow.on.push.tags).toEqual(["herdr-ud/*"])
  const native = yaml.parse(
    await readFile(".github/workflows/herdr-native-build.yml", "utf8"),
  ) as any
  expect(workflow.on.pull_request).toBeNull()
  expect(workflow.on.workflow_dispatch.inputs.suite.default).toBe("full")
  expect(native.on.workflow_call.inputs.source_sha.required).toBe(true)
  expect(native.on.workflow_call.inputs.release_tag.required).toBe(true)
  expect(Object.keys(native.on)).toEqual(["workflow_call"])
  expect(native.permissions.contents).toBe("read")
  expect(
    workflow.jobs.validate.steps.some(
      (step: { uses?: string }) => step.uses === "taiki-e/install-action@just",
    ),
  ).toBe(true)
  expect(workflow.jobs.validate.needs).toBe("changes")
  expect(workflow.jobs.validate.if).toBe(
    "needs.changes.outputs.validate == 'true'",
  )
  expect(workflow.jobs.build.needs).toEqual(["changes", "validate"])
  expect(workflow.jobs.build.if).toBe(
    "needs.changes.outputs.herdr_native == 'true'",
  )
  expect(workflow.jobs.build.uses).toBe(
    "./.github/workflows/herdr-native-build.yml",
  )
  expect(workflow.jobs.build.with).toEqual({
    profile: "${{ needs.changes.outputs.herdr_runner }}",
    source_sha: "${{ needs.validate.outputs.source_sha }}",
    release_tag: "${{ needs.validate.outputs.tag }}",
    platforms: "${{ needs.changes.outputs.platforms }}",
  })
  expect(workflow.jobs.build.secrets).toBeUndefined()
  expect(workflow.jobs.prepare.needs).toEqual(["changes", "validate", "build"])
  expect(workflow.jobs.prepare.if).toBe("needs.changes.outputs.prepare == 'true'")
  expect(workflow.jobs.publish.needs).toEqual([
    "changes",
    "validate",
    "prepare",
  ])
  expect(workflow.jobs.publish.if).toBe("needs.changes.outputs.publish == 'true'")
  const matrixOutput = join(await temp(), "matrix")
  const selection = Bun.spawnSync(
    ["bash", "-c", native.jobs.targets.steps[0].run],
    { env: { ...process.env, PLATFORMS: "all", GITHUB_OUTPUT: matrixOutput } },
  )
  expect(selection.exitCode, selection.stderr.toString()).toBe(0)
  const matrix = JSON.parse((await readFile(matrixOutput, "utf8")).slice("matrix=".length))
  expect(matrix.include.map((item: { asset: string }) => item.asset)).toEqual(ASSETS)
  expect(workflow.permissions.contents).toBe("read")
  expect(workflow.jobs.publish.permissions.contents).toBe("write")
  for (const name of ["validate", "prepare"]) {
    expect(workflow.jobs[name].permissions?.contents).not.toBe("write")
    expect(
      workflow.jobs[name].steps.some((step: any) => step.env?.GH_TOKEN),
    ).toBe(false)
  }
  expect(workflow.jobs.validate.steps[0].with.ref).toBe(
    "${{ github.event.pull_request.head.sha || github.sha }}",
  )
  expect(native.jobs.build.steps[0].with.ref).toBe("${{ inputs.source_sha }}")
  expect(native.jobs.build.steps[0].with["persist-credentials"]).toBe(false)
  expect(native.jobs.build.steps.some((step: any) => step.env?.GH_TOKEN)).toBe(
    false,
  )
  expect(
    native.jobs.build.steps.find(
      (step: any) => step.uses === "dtolnay/rust-toolchain@stable",
    ).with.toolchain,
  ).toBe("1.96.1")
  const guard = workflow.jobs.validate.steps.find(
    (step: any) => step.run === "python3 herdr/scripts/ghostty_inputs.py --check-pin",
  )
  expect(guard.if).toBe("needs.changes.outputs.publish == 'true'")
  expect(workflow.jobs.build.needs).toContain("validate")
  for (const name of ["prepare", "publish"]) {
    const checkout = workflow.jobs[name].steps.find((step: { uses?: string }) =>
      step.uses?.startsWith("actions/checkout@"),
    )
    expect(checkout?.with?.ref).toBe("${{ needs.validate.outputs.source_sha }}")
  }
  const prepareSteps = workflow.jobs.prepare.steps
  expect(
    prepareSteps.some((step: any) =>
      step.run?.includes('publish.ts prepare "$RELEASE_TAG"'),
    ),
  ).toBe(true)
  const upload = prepareSteps.find(
    (step: any) => step.uses === "actions/upload-artifact@v7",
  )
  const download = workflow.jobs.publish.steps.find(
    (step: any) => step.uses === "actions/download-artifact@v8",
  )
  expect(download.with.name).toBe(upload.with.name)
  expect(upload.with.name).toContain("needs.validate.outputs.source_sha")
})

test("public release API download uses encoded tag and real asset responses", async () => {
  const { downloadPublicRelease } = await import("./install")
  const root = await temp()
  const files = fixture()
  let tagRequested = false
  const http = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/releases/tags/herdr-ud%2Fv0.9.4") {
        tagRequested = true
        return Response.json({
          assets: Object.keys(files).map((name) => ({
            name,
            browser_download_url:
              new URL(name, request.url).origin + "/" + name,
          })),
        })
      }
      const value = files[path.slice(1) as keyof typeof files]
      return new Response(value ?? "not found", { status: value ? 200 : 404 })
    },
  })
  try {
    await downloadPublicRelease(
      http.url.toString().replace(/\/$/, ""),
      "herdr-ud/v0.9.4",
      asset,
      root,
    )
    expect(tagRequested).toBe(true)
    await verify(root, "0.9.4", asset)
  } finally {
    http.stop(true)
  }
})

test("just release flags use the XDG cache and install into a temporary home", async () => {
  const { mkdir } = await import("node:fs/promises")
  const root = await temp()
  const hostAsset = platformAsset()
  const dir = join(root, "cache/herdr-ud/0.9.4", hostAsset)
  await mkdir(dir, { recursive: true })
  const hash = createHash("sha256").update(binary).digest("hex")
  await writeFile(join(dir, hostAsset), binary)
  await writeFile(join(dir, "checksums.txt"), `${hash}  ${hostAsset}\n`)
  await writeFile(
    join(dir, "release-metadata.json"),
    JSON.stringify({
      version: "0.9.4",
      tag: "herdr-ud/v0.9.4",
      commit: "a".repeat(40),
      assets: { [hostAsset]: hash },
    }),
  )
  const env = {
    ...process.env,
    HOME: root,
    XDG_CACHE_HOME: join(root, "cache"),
  }
  for (const flag of ["--get", "--ver"]) {
    const proc = Bun.spawn(["just", "herdr-install", flag, "v0.9.4"], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    expect(await proc.exited).toBe(0)
    expect(stderr).not.toContain("error:")
    expect(stdout).toContain(
      flag === "--get" ? join(dir, hostAsset) : join(root, ".local/bin/herdr"),
    )
  }
  expect(await readFile(join(root, ".local/bin/herdr"), "utf8")).toBe(binary)
})

test("draft lookup selects the requested release and rejects publication races", async () => {
  const { draftReleaseId } = await import("./publish")
  const tag = "herdr-ud/v0.9.4"
  const releases = [
    { id: 10, tag_name: "unrelated", draft: false },
    { id: 20, tag_name: tag, draft: true },
  ]
  expect(draftReleaseId(releases, tag)).toBe(20)
  expect(() => draftReleaseId([], tag)).toThrow("missing")
  releases[1]!.draft = false
  expect(() => draftReleaseId(releases, tag)).toThrow("published")
})
