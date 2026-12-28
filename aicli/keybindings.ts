import { lstat, realpath } from "node:fs/promises"

// Atomic rename must replace a linked profile's target, never the link.
// A dangling link fails preflight before any sibling file is written.
export async function keybindingsTarget(path: string): Promise<string> {
  const file = await lstat(path).catch(error => {
    if (error.code !== "ENOENT") throw error
  })
  return file?.isSymbolicLink() ? realpath(path) : path
}
