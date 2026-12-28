/** Read-only checks for workstation tools outside the package locks. */
import { existsSync } from "node:fs"
import { join } from "node:path"

const rustRepair = "just rust-install"
const systemRepair = "check the platform setup in README.md"

const probes: [string[], string][] = [
  [["bun", "--version"], "just bun-bootstrap"],
  [["just", "--version"], "just mise-install"],
  [["nvim", "--version"], "just mise-install"],
  [["agy", "--version"], "just mise-install"],
  [["codex", "--version"], "just codex-install"],
  [["git", "--version"], systemRepair],
  [["curl", "--version"], "just i-bash"],
  [["bash", "--version"], systemRepair],
  [["zsh", "--version"], "just i-bash"],
  [["python3", "--version"], systemRepair],
  [["make", "--version"], "just i-bash"],
  [["cc", "--version"], "just i-bash"],
  [["c++", "--version"], "just i-bash"],
  [["clang-format", "--version"], "just i-bash"],
  [["sqlite3", "--version"], "just i-bash"],
  [["gpg", "--version"], "just i-bash"],
  [["ssh", "-V"], "just i-bash"],
  [["rsync", "--version"], "just i-bash"],
  [["unzip", "-v"], "just i-bash"],
  [["go", "version"], systemRepair],
  [["kubectl", "version", "--client"], "just mise-install"],
  [["terraform", "version"], "just mise-install"],
  [["rustup", "--version"], rustRepair],
  [["rustc", "--version"], rustRepair],
  [["cargo", "--version"], rustRepair],
  [["rustfmt", "--version"], rustRepair],
  [["cargo-clippy", "--version"], rustRepair],
  [["rust-analyzer", "--version"], rustRepair],
]

// A proxy on PATH can exist but fail when the underlying tool is missing.
export function probeVersion(args: string[], repair: string): string {
  try {
    const result = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" })
    const stdout = result.stdout.toString().trim()
    const stderr = result.stderr.toString().trim()
    if (result.exitCode !== 0) {
      throw new Error(stderr || stdout || `exit code ${result.exitCode}`)
    }
    return `${args[0]}: ${(stdout || stderr).split("\n")[0]}`
  } catch (error) {
    throw new Error(`${args.join(" ")} failed: ${error} (repair: ${repair})`)
  }
}

export function checkTools(): number {
  let failed = false
  for (const [args, repair] of probes) {
    try {
      console.log(probeVersion(args, repair))
    } catch (error) {
      console.error(error)
      failed = true
    }
  }

  try {
    const result = Bun.spawnSync(["rustc", "--print", "sysroot"])
    const sysroot = result.stdout.toString().trim()
    if (result.exitCode !== 0 || !existsSync(join(
      sysroot, "lib/rustlib/src/rust/library/core/src/lib.rs",
    ))) {
      throw new Error("Rust standard library sources are missing")
    }
    console.log("rust-src: installed")
  } catch (error) {
    console.error(`${error} (repair: ${rustRepair})`)
    failed = true
  }

  // These Linux baseline tools do not all support a version command.
  if (process.platform === "linux") {
    for (const tool of ["bwrap", "pass", "trash"]) {
      const path = Bun.which(tool)
      if (path) {
        console.log(`${tool}: ${path}`)
      } else {
        console.error(`${tool} is missing from PATH (repair: just i-bash)`)
        failed = true
      }
    }
  }
  return failed ? 1 : 0
}

if (import.meta.main) process.exit(checkTools())
