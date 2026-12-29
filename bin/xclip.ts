#!/usr/bin/env bun
/**
 * xclip replacement for Wayland (Omarchy) and WSL.
 *
 * The real xclip only reaches the X11 clipboard. Hyprland does not share that
 * with Wayland apps, and WSL does not share it with Windows. This program
 * implements the xclip 0.13 command line on the clipboard you paste from:
 *
 * - Wayland: `wl-copy` and `wl-paste`, with images and the primary selection.
 * - WSL: `pbcopy` and `pbpaste` (the `wsl-clipboard` bridge). Text only, and
 *   every selection maps to the one Windows clipboard.
 *
 * `bin/xclip` is a symlink to this file. See "xclip replacement" in
 * README.md for the supported options and known differences.
 */
import { readFileSync } from "node:fs"

export type Mode = "in" | "out"

export type Selection = "primary" | "secondary" | "clipboard" | "buffer-cut"

export interface XclipArgs {
  mode: Mode
  selection: Selection
  /** Value of -target, or null when not given. */
  target: string | null
  filter: boolean
  rmlastnl: boolean
  verbose: boolean
  help: boolean
  version: boolean
  /** Input files, in order. Ignored in output mode, as in xclip. */
  files: string[]
}

/** Option names from xclip 0.13, without the leading dash. */
export const OPTION_NAMES: readonly string[] = [
  "in",
  "out",
  "loops",
  "display",
  "help",
  "selection",
  "noutf8",
  "target",
  "rmlastnl",
  "version",
  "silent",
  "quiet",
  "verbose",
  "filter",
]

/** Options that consume the following argument as their value. */
export const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "loops",
  "display",
  "selection",
  "target",
])

/** Target names that mean plain text. */
export const TEXT_TARGETS: ReadonlySet<string> = new Set([
  "UTF8_STRING",
  "STRING",
  "TEXT",
  "COMPOUND_TEXT",
  "text/plain",
  "text/plain;charset=utf-8",
  "text/plain;charset=UTF-8",
])

/** Output of `xclip -o -t TARGETS` on WSL, matching xclip 0.13 for text. */
export const TARGETS_LISTING = "TARGETS\nUTF8_STRING\n"

/** An error that maps to an xclip exit code and stderr message. */
export class XclipError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = 1,
  ) {
    super(message)
  }
}

/**
 * Resolve a command-line word to a full option name the way xclip's Xlib
 * parser does: an exact name, or a prefix that matches exactly one name.
 * Returns null for non-options and ambiguous prefixes such as `-s`.
 */
export const resolveOption = (word: string): string | null => {
  if (!word.startsWith("-") || word.length < 2) return null
  const key = word.slice(1)
  if (OPTION_NAMES.includes(key)) return key
  const matches = OPTION_NAMES.filter((name) => name.startsWith(key))
  return matches.length === 1 ? matches[0]! : null
}

/**
 * Map a -selection value to a selection. xclip reads only the first
 * letter, case-insensitively, and falls back to primary.
 */
export const selectionFromValue = (value: string): Selection => {
  switch (value.charAt(0).toLowerCase()) {
    case "c":
      return "clipboard"
    case "s":
      return "secondary"
    case "b":
      return "buffer-cut"
    default:
      return "primary"
  }
}

/**
 * Parse xclip arguments. Repeated options keep the last value, and words
 * that are not options become input files. A value option at the end of
 * the arguments, with nothing to consume, is also treated as a file.
 */
export const parseArgs = (argv: readonly string[]): XclipArgs => {
  const args: XclipArgs = {
    mode: "in",
    selection: "primary",
    target: null,
    filter: false,
    rmlastnl: false,
    verbose: false,
    help: false,
    version: false,
    files: [],
  }

  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!
    const option = resolveOption(word)

    if (option === null) {
      args.files.push(word)
      continue
    }

    if (VALUE_OPTIONS.has(option)) {
      if (i + 1 >= argv.length) {
        args.files.push(word)
        continue
      }
      const value = argv[++i]!
      if (option === "selection") args.selection = selectionFromValue(value)
      if (option === "target") args.target = value
      continue
    }

    switch (option) {
      case "in":
        args.mode = "in"
        break
      case "out":
        args.mode = "out"
        break
      case "help":
        args.help = true
        break
      case "version":
        args.version = true
        break
      case "filter":
        args.filter = true
        break
      case "rmlastnl":
        args.rmlastnl = true
        break
      case "verbose":
        args.verbose = true
        break
      // noutf8, silent, and quiet change nothing here.
    }
  }

  return args
}

/** Remove one trailing newline, if present. */
export const stripLastNewline = (data: Uint8Array): Uint8Array =>
  data.length > 0 && data[data.length - 1] === 0x0a
    ? data.subarray(0, data.length - 1)
    : data

export const HELP_TEXT = `Usage: xclip [OPTION] [FILE]...
Read or write the Wayland or Windows clipboard (xclip 0.13 command line).

  -i, -in          read into the clipboard from standard input or files
                   (default)
  -o, -out         print the clipboard to standard out
  -l, -loops       accepted and ignored
  -d, -display     accepted and ignored
  -h, -help        usage information
      -selection   "primary" (default) or "clipboard"; "secondary" and
                   "buffer-cut" use the clipboard. WSL has only one clipboard
      -noutf8      accepted and ignored
  -t, -target      type to copy or paste, such as image/png (text only on
                   WSL); -o -t TARGETS lists what is on the clipboard
  -r, -rmlastnl    remove the last newline character if present
  -f, -filter      also print the input to standard out
      -version     version information
      -silent      accepted and ignored
      -quiet       accepted and ignored
      -verbose     running commentary
`

export const VERSION_TEXT =
  "xclip version 0.13 (dotfiles replacement for Wayland and WSL)\n"

const errnoMessages: Record<string, string> = {
  ENOENT: "No such file or directory",
  EACCES: "Permission denied",
  EISDIR: "Is a directory",
}

/** Read the input files, or stdin when there are none. */
const readInput = async (files: readonly string[]): Promise<Uint8Array> => {
  if (files.length === 0) return await Bun.stdin.bytes()

  const chunks: Uint8Array[] = []
  for (const file of files) {
    try {
      chunks.push(readFileSync(file))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ""
      throw new XclipError(`${file}: ${errnoMessages[code] ?? String(err)}`)
    }
  }
  return Buffer.concat(chunks)
}

/** Resolve a helper command on PATH or fail with a clear message. */
const requireCommand = (name: string): string => {
  const path = Bun.which(name)
  if (path === null) throw new XclipError(`${name} not found on PATH`)
  return path
}

/** Run a clipboard command with `input` on stdin and return its stdout. */
const runCommand = async (
  [name, ...args]: [string, ...string[]],
  input?: Uint8Array,
): Promise<Uint8Array> => {
  const proc = Bun.spawn([requireCommand(name), ...args], {
    stdin: input ? new Blob([new Uint8Array(input)]) : "ignore",
    stdout: input ? "ignore" : "pipe",
    // wl-copy stays running to serve the clipboard and would hold a pipe open.
    stderr: name === "wl-copy" ? "ignore" : "inherit",
  })
  const [output, exitCode] = await Promise.all([
    proc.stdout ? new Response(proc.stdout).bytes() : new Uint8Array(),
    proc.exited,
  ])
  if (exitCode !== 0) {
    throw new XclipError(`${name} exited with status ${exitCode}`)
  }
  return output
}

interface Clipboard {
  name: string
  copy(data: Uint8Array, args: XclipArgs): Promise<unknown>
  paste(args: XclipArgs): Promise<Uint8Array>
  targets(args: XclipArgs): Promise<Uint8Array>
}

const isText = (target: string | null): boolean =>
  target === null || TEXT_TARGETS.has(target)

const waylandSelection = ({ selection }: XclipArgs): string[] =>
  selection === "primary" ? ["--primary"] : []

const wayland: Clipboard = {
  name: "Wayland",
  copy(data, args) {
    // Empty input copies empty text, as in xclip. Omarchy restores the previous
    // copy after `wl-copy --clear`, so that would not clear anything.
    const type = isText(args.target) ? "text/plain" : args.target!
    const selection = waylandSelection(args)
    return runCommand(["wl-copy", ...selection, "--type", type], data)
  },
  async paste(args) {
    const selection = waylandSelection(args)
    let type = args.target!
    if (isText(args.target)) {
      // `--type text` also accepts HTML, which browsers offer with an image.
      const offered = Buffer.from(await wayland.targets(args)).toString()
      if (!/^(text\/plain|(UTF8_STRING|STRING|TEXT)$)/m.test(offered)) {
        throw new XclipError("the clipboard has no plain text")
      }
      type = "text"
    }
    return runCommand(["wl-paste", ...selection, "--no-newline", "--type", type])
  },
  targets: (args) =>
    runCommand(["wl-paste", ...waylandSelection(args), "--list-types"]),
}

const requireText = ({ target }: XclipArgs): void => {
  if (!isText(target)) {
    throw new XclipError(`target '${target}' is not supported (text only)`)
  }
}

const windows: Clipboard = {
  name: "Windows",
  async copy(data, args) {
    requireText(args)
    // pbcopy rejects empty input; clip.exe with no input clears the clipboard.
    await (data.length > 0 ? runCommand(["pbcopy"], data) : runCommand(["clip.exe"]))
  },
  async paste(args) {
    requireText(args)
    return runCommand(["pbpaste"])
  },
  targets: async () => Buffer.from(TARGETS_LISTING),
}

/** The same test as `is_wsl` in linux/bash/bashlib.sh. */
const isWsl = (): boolean => {
  if (process.env.WSL_DISTRO_NAME) return true
  try {
    return /microsoft/i.test(readFileSync("/proc/version", "utf8"))
  } catch {
    return false
  }
}

/** Check WSL first, because WSLg also sets WAYLAND_DISPLAY. */
const findClipboard = (): Clipboard => {
  if (isWsl()) return windows
  if (process.env.WAYLAND_DISPLAY) return wayland
  throw new XclipError("no clipboard here (needs a Wayland session or WSL)")
}

/** Run xclip with the given arguments. Returns the exit code. */
export const run = async (argv: readonly string[]): Promise<number> => {
  const args = parseArgs(argv)

  if (args.help) {
    process.stderr.write(HELP_TEXT)
    return 0
  }
  if (args.version) {
    process.stderr.write(VERSION_TEXT)
    return 0
  }

  try {
    const clipboard = findClipboard()
    if (args.verbose) {
      process.stderr.write(
        `Using selection: ${args.selection} (${clipboard.name} clipboard)\n`,
      )
    }

    if (args.mode === "out") {
      if (args.target === "TARGETS") {
        await Bun.write(Bun.stdout, await clipboard.targets(args))
        return 0
      }
      const data = await clipboard.paste(args)
      await Bun.write(Bun.stdout, args.rmlastnl ? stripLastNewline(data) : data)
      return 0
    }

    const input = await readInput(args.files)
    const data = args.rmlastnl ? stripLastNewline(input) : input
    await clipboard.copy(data, args)
    if (args.filter) await Bun.write(Bun.stdout, data)
    return 0
  } catch (err) {
    // The reader closed early, as in `xclip -o | head -c1`.
    if ((err as NodeJS.ErrnoException).code === "EPIPE") return 1
    if (!(err instanceof XclipError)) throw err
    process.stderr.write(`xclip: ${err.message}\n`)
    return err.exitCode
  }
}

if (import.meta.main) {
  process.exit(await run(process.argv.slice(2)))
}
