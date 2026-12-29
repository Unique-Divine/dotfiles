# mise: pinned CLI tools

`config.toml` pins CLI tools that install from upstream release binaries, and
`mise.lock` records the download URL and checksum for each pinned version and
platform. `just sync` links this directory to
`~/.config/mise` and runs `just mise-install`.

`just mise-install` installs a pinned mise to `~/.local/bin/mise` if it is
missing, then runs `mise install --locked`. Tools run through
`~/.local/share/mise/shims`, which `linux/zsh/zshenv` puts first on PATH, so
agents and non-interactive shells see the same binaries as an interactive
shell. bash and sh never read `zshenv`, and long-running agents keep the PATH
they started with, so `bun mise/links.ts --run` also links each active shim into
`~/.local/bin`, which almost every PATH includes. It never replaces a real
file there. Both linking and health checks use `mise bin-paths --json` to
identify commands provided by the active configuration. The shared shims
directory can also contain commands from installed but inactive tools, such
as Node or uv. Those commands do not become managed just because their shims
exist. Existing standalone binaries and dotfiles links remain intact.
Previously managed links for inactive commands are removed, while the mise
installations and shims remain available for project-specific use. Discovery
errors stop linking before it changes any files.

`just health` fails when a pinned tool is missing, at the wrong
version, or shadowed by another copy on PATH.

## Bun only, no Node

These dotfiles install no Node.js or npm. Bun runs JavaScript, installs
packages, and owns the global JavaScript tools in `bun/global/package.json`,
including Neovim's JavaScript language servers. `bin/node` runs Bun, `bin/npx`
runs `bunx`, and `bin/npm` exits 1 with the Bun equivalent of the command.
Registry commands that need real npm run it through Bun:
`bunx npm@12.2.0 publish`.

Do not install Node with mise. mise creates `npm`, `npx`, and `corepack`
shims for an installed Node even when it is inactive, and those shims fail
because nothing later on PATH provides them. `bun mise/dead-shims.ts --check`,
part of `just health`, reports such shims. Fix one with
`mise uninstall <tool>@<version> && mise reshim`.

## Add or bump a tool

```bash
mise use -g ripgrep@15.2.0      # edits config.toml in this directory
mise lock --global --platform linux-arm64,linux-x64,macos-arm64
just mise-install
```

Check the backend first with `mise tool <name>`. Prefer `aqua:` backends,
which verify checksums; avoid `asdf:` plugins, which run shell scripts.

## xurl

[xurl](https://github.com/xdevplatform/xurl) is X's official API command-line tool.
Sign in from a private terminal. It keeps app keys and tokens in `~/.xurl/`, so
never commit, print, or copy that directory.

## Herdr Jiyuu

The GitHub backend installs the `herdr-jiyuu` executable from
[jiyuu](https://github.com/Unique-Divine/jiyuu/tree/main/herdr-jiyuu) releases
tagged `herdr-jiyuu/v*`. Mori comes from the same repository, and mise accepts
each key once, so section `[tool_alias]` gives the plugin its own name. The lockfile pins the archive checksums for
Linux and macOS on both x86-64 and Arm64. If a standalone `herdr-jiyuu` binary
occupies `~/.local/bin/herdr-jiyuu`, `just mise-install` keeps it and reports
that it still occupies the shim path. To use the pinned CLI in every shell,
move the standalone binary aside and rerun `just mise-install` to link the
mise shim. The health check reports the conflict until you move the file.

Inspect the installed executable and version with these commands.

```bash
herdr_jiyuu_bin="$(mise which herdr-jiyuu --tool herdr-jiyuu)"
"$herdr_jiyuu_bin" --version
```

Herdr launches the executable recorded in its plugin manifest. Run recipe
`just herdr-jiyuu-register` after installing a new pin to refresh the manifest.
[Herdr registration and migration](../herdr-cfg/README.md#install-or-update-the-plugin)

## Mori

With Mori 0.15.2 or later, the CLI, MCP clients, and background reindex
share `~/.cache/mori`. For a separate graph, run `mori --home DIR ...`.

If you use a per-release graph, close all Mori sessions and stop its daemon.
Move `~/.cache/mori-<version>/cache` to `~/.cache/mori` **before `just sync`**
or any other first start of 0.15.2. Sync installs Mori and starts a background
reindex. If the destination exists, keep both folders until you choose which
graph to use.

Use the absolute path to
`~/.local/share/mise/installs/github-unique-divine-jiyuu/latest/mori`
for the MCP server `mori-graph` and for each hook. Expand `~` before saving
the path. Append `hook-augment` to the hook command. Remove `CBM_CACHE_DIR`
and `CBM_RUNTIME_DIR` from both. The `latest` link follows upgrades and
works in projects where mise refuses to run shims.

On Linux, `just sync` keeps releases in use by processes, client configs,
hooks, or tracked mise configs. It skips cleanup if a check fails.

### Recover an Existing Mori Setup

From the dotfiles checkout with its mise configuration linked, run

```bash
mise install --locked github:Unique-Divine/jiyuu
mori --version
just mcp-sync --run
mori cli list_projects --format json
```

MCP sync updates versioned mise launches and removes matching per-release
folder pairs. It preserves custom paths and launches with `--home`.
On a fresh machine, register the server in one client first. Configure
and approve hooks separately. Reindex missing projects
and recreate their cross-repo links. If the old daemon blocks migration,
run `mori daemon stop` and retry.

The command `just mori-recovery-smoke` checks repeated recovery in a
temporary home with Python 3.11+, mise, Bun, and the Claude CLI. Run
`bun install --frozen-lockfile` in the checkout first.

[Release installation and rollback](https://github.com/Unique-Divine/jiyuu/blob/main/mori/README.md#install)

## Fresh machine

`just` itself comes from mise, so bootstrap before running `just sync`:

```bash
cd "$DOTFILES"
curl -fsSL https://mise.run | MISE_VERSION=v2026.11.5 sh
mkdir -p ~/.config && ln -sfn "$PWD/mise" ~/.config/mise   # just sync manages this link later
~/.local/bin/mise install --locked
```

mise downloads from GitHub. It uses the `gh` login for API requests when one
exists; without it, anonymous requests are limited to 60 per hour.
