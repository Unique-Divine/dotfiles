import { lstat, realpath } from "node:fs/promises"

// Atomic rename must replace a linked profile's target, never the link.
// Reject dangling links and shared targets before any sibling write.
export async function keybindingsTarget(path: string, siblings: string[]) {
  const file = await lstat(path).catch(error => {
    if (error.code !== "ENOENT") throw error
  })
  if (!file) return path
  const target = await realpath(path)
  for (const sibling of siblings) {
    const other = await realpath(sibling).catch(error => {
      if (error.code !== "ENOENT") throw error
    })
    if (target === other) throw new Error(`Keybindings share a target with ${sibling}`)
  }
  return target
}
