# Dotfiles

## Commands

- **Test:** `just test`, or `bun test path/to/test.ts` for one file
- **Typecheck:** `bun check`. Use a compiler only when you need its output or a
  framework requires it.

## Conventions

- Use the directory as the commit prefix: "codex: Commit body", not
  "chore(codex): Commit body". I hate "chore".
- Put anything that acts like a command in a small program under `bin/`,
  listed in `linux/zsh/managed-links.jsonl`, not in a shell function or alias.
  PATH reaches agents and the subprocesses that Go, Python, or Bun start; shell
  startup files do not. `bin/node`, `bin/npm`, and `bin/npx` are examples.
- Write scripts in zero-dependency Bun TypeScript or Python. Use Bash only for
  a few lines of glue.
- In TypeScript, run shell commands with `@uniquedivine/bash`, not Bun's `$`.
- Test with real data and temporary files, not mocks.
- Indent with 2 spaces and keep lines to about 80 characters.
