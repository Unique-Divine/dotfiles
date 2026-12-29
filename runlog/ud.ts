// One writer per invocation. The Rust caller owns stdout and the exit status.
import { createInterface } from "node:readline"
import { startRun } from "./runlog"

const [, , tool, cwd, ...argv] = process.argv
const log = startRun(tool!, { cwd, argv })
console.log(log.runId ?? "")
for await (const line of createInterface({ input: process.stdin })) {
  const { event, ...fields } = JSON.parse(line)
  if (event === "end") {
    log.end(fields.exit)
    break
  }
  log.event(event, fields)
}
