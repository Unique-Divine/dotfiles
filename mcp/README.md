# MCP Servers

Default sync takes the union of local Codex, Claude Code, and Cursor MCP
servers by name. Add a server in any of them, then run `ud boku sync` or the
MCP-only command below. Existing definitions stay in place, even when they
differ. Codex stores definitions needed by generated launchers, but does not
win configuration disagreements during default sync.

The [Codex footer](../codex/README.md#custom-footer) is local to Codex.
`just sync` registers it before MCP sync, which skips `codex-footer` when
exporting to Claude and Cursor.

```bash
just mcp-sync --dry-run       # preview
just mcp-sync --run           # union, without other machine setup
just mcp-sync --check         # used by just health; fails on missing pins
just mcp-sync --export        # servers as JSON, for --import elsewhere
just mcp-sync --from claude --run  # explicitly prefer Claude settings
just mcp-sync --from codex --run   # explicitly prefer Codex settings
just mcp-sync --from codex --servers discord-mcp --run  # reconcile only Discord
just mcp-sync --from cursor --run  # explicitly prefer Cursor settings
```

## Jiyuu Pins

[`pins.ts`](pins.ts) pins the MCP servers published from
[Jiyuu](https://github.com/Unique-Divine/jiyuu) for existing stdio
configurations. Each pin is `latest`, so a new release reaches every machine
the next time its server starts. The shared Discord service and its encrypted stdio
fallback share the release in [`discord-pin.txt`](discord-pin.txt).

| Codex server   | Package                                  | Runner |
| -------------- | ---------------------------------------- | ------ |
| `discord-mcp`  | npm `@uniquedivine/mcp-discord`          | `bunx` |
| `slack`        | npm `@uniquedivine/mcp-slack`            | `bunx` |
| `telegram-mcp` | PyPI `uniquedivine-telegram-mcp`         | `uvx`  |

Before the union, sync sets `command` and `args` of each named Codex entry to
its pin, such as `bunx @uniquedivine/mcp-slack@latest`. It preserves `cwd`,
`enabled`, and timeouts. Slack and Telegram pins remove legacy credential
settings from managed launches. Claude Code and Cursor
launchers read the Codex entry when a server starts, so they run the same
release. Sync doesn't create a missing entry, because only you can add its
`env`; it prints a warning, and `--check` fails until the entry exists. To
copy entries from a machine that has them, see
[Move Servers to Another Machine](#move-servers-to-another-machine). It leaves a `url` entry alone, such as a
shared Discord server over HTTP.

Sync also replaces a direct Claude Code or Cursor definition of a pinned
server with the Codex launcher when it's a pre-pin Jiyuu launch, such as
`mcp-discord`, `slack-mcp`, or a command that points into the checkout's
`mcp/<server>`. It backs up the replaced entry first and names env keys that
differ from the Codex entry, never their values. `--check` fails until that
migration runs. Sync leaves other direct definitions, such as a remote HTTP
server or a launch that also sets `envFile` or `cwd`, alone with a warning,
and skips migration while the Codex entry is disabled.

### Slack Encrypted Profile

Slack MCP 5 uses the matching npm helper when available. It can use a local
`encrypt-secrets` executable or recover it from the verified Jiyuu release.
Run setup on each machine before syncing its Slack launchers.

```sh
bunx @uniquedivine/mcp-slack@latest --setup
bunx @uniquedivine/mcp-slack@latest --doctor
```

Sync strips legacy Slack token and cookie keys from managed stdio definitions.
It also redacts those keys from exports and new migration backups. It does not
copy credential stores.
After verifying a Slack read on each updated client, remove the legacy
`~/.slack-mcp-tokens.json` by path where present.

### Telegram Shared Service

A saved Telegram login allows one connection at a time, so one user service
holds it and every client connects through the package's bridge. File
[`systemd/telegram-mcp.service`](../systemd/telegram-mcp.service) runs
`uvx uniquedivine-telegram-mcp@latest` with `TELEGRAM_MCP_SHARED=1` and the
encrypted `default` profile, on a private socket under
`~/.boku/telegram-mcp/run/`. Link and enable it once:

```sh
ln -s ~/boku/dotfiles/systemd/telegram-mcp.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now telegram-mcp
```

Sync pins each client entry to
`uvx --from uniquedivine-telegram-mcp@latest telegram-mcp-bridge` with only
`UV_PYTHON=3.13`. It strips credentials and the old per-client stdio settings
(`TELEGRAM_STORED_ACCOUNTS`, `TELEGRAM_BROKER`, and similar) and backs up the
previous config before writing. After a Telegram MCP release, restart the
service with `systemctl --user restart telegram-mcp`. Provision the `default`
profile on each machine first; a new operating system counts as a new
Telegram device, so sign in again with
`telegram-mcp-generate-session --qr`.

### Discord Encrypted Profile

Normal sync preserves Discord launches that still use `DISCORD_TOKEN` or
`--config`. Start Discord MCP 2.0.1 or later with its existing launch settings
so it can verify the bot and create the encrypted profile. Then run
`just discord-mcp stdio` to preview the client changes and
`just discord-mcp stdio --run` to remove the legacy settings.

### Hold Back a Release

Pins are `latest`, so releases need no change here. To keep a server off a bad
release:

1. Set the server's `version` line in `pins.ts` to the last good release, and
   update the `latest` test in `pins.test.ts`.
2. Run `bun test mcp/pins.test.ts`, then `just mcp-sync --dry-run`.
3. After merging, run `ud boku sync`. Sessions started afterward run that
   release. Set it back to `latest` once a fixed release is out.

`just mcp-sync --check`, and so `just health`, fails while a Codex entry
differs from its pin.

### Run From a Local Jiyuu Checkout

For development, set `JIYUU_MCP_LOCAL` to a comma-separated list of server
names, or `all`, when you sync:

```bash
JIYUU_MCP_LOCAL=discord-mcp just mcp-sync --run
JIYUU_MCP_LOCAL=all ud boku sync
```

Selected servers run from `$REPO/boku/jiyuu`: Discord and Slack through `bun`
on their source entry, and Telegram through `uv --directory mcp/telegram run
main.py`. Local Slack requires an up-to-date Jiyuu checkout with
`mcp/slack/src/cli.ts`. Use the default registry launch on older checkouts.
Install the component's dependencies first, for example
`just --justfile mcp/discord/justfile install` in Jiyuu. The setting lasts
only while the variable is set: the next sync without it restores the pins,
and `--check` without it reports the local entries as drift.

## Union and Directional Sync

- A name missing from another platform is added when its definition can be
  represented there. Equivalent settings are a no-op.
- Existing names with different settings are preserved. Sync and health print
  advisory warnings with platform names and differing field names, never
  values. Warnings alone do not fail health. Missing propagatable servers do.
- When a name differs and a third platform lacks it, fill the missing entry
  from Codex first, then Claude, then Cursor. This order never replaces an
  existing entry during default sync.
- `--from` chooses the source for overlapping names and corrects other
  platforms. Destination-only names remain and participate in the union.
- `just mcp-ingest` and `just mcp-ingest cursor` are compatibility commands for
  directional reconciliation. Unlike the old recipe, selecting the source
  authorizes replacements without an additional `--force`.
- Default sync never deletes servers. Removing an independent definition from
  only one platform restores it from another. Remove it everywhere to keep it
  gone. A dangling generated launcher has no settings to restore, so sync
  warns and preserves it.
  A launcher referencing an HTTP definition also warns; explicit directional
  sync replaces it with the correct HTTP entry, including on a retry after
  an interrupted transport change.
- Disabled Codex entries stay disabled. SSE, interpolation, and platform-only
  auth fields are preserved and reported when they cannot be mapped.
- Only local user configurations participate. Claude-hosted connectors,
  project entries, and OAuth sessions are not imported.

The old `mcp/ingest.ts` remains available as a low-level, one-source importer
with its existing clash and `--force` behavior. The standalone
`claude/mcp.ts` and `cursor/mcp.ts` exporters also retain their older one-way
behavior, including managed deletions. Normal sync and health use the union
coordinator instead.

## Entry shapes

A **stdio** server (one with `command`) becomes a launcher entry:

```json
{
  "type": "stdio",
  "command": "/home/me/.bun/bin/bun",
  "args": [
    "/path/to/dotfiles/claude/mcp-launch.ts",
    "--source", "/home/me/.codex/config.toml",
    "notion-mcp"
  ]
}
```

The entry has no `env`. When a tool starts the server, `mcp-launch.ts` reads
that server's `command`, `args`, `env`, and `cwd` from the Codex file and
passes `env` only to the child process. Tokens stay in one file. Edit a token
in `config.toml` and the next session uses it with no resync.

Cursor entries are the same without `"type"`.

A **url** server is copied as is. Codex `http_headers` becomes `headers`, and
Claude entries get `"type": "http"`. A url server that uses
`bearer_token_env_var` or `env_http_headers` is skipped, because the JSON
configs have no equivalent that keeps the secret out of the file. Each tool
runs its own OAuth login for url servers that need it.

A Codex server with `enabled = false` remains disabled and is not propagated.

## Shared Discord Service

On Linux with a working systemd user manager, Discord can run as one
loopback HTTP service. Run `just sync` to link the user unit and launcher.
The server loads its encrypted profile through the helper supplied by the
package.

From dotfiles, run `just discord-mcp shared` to preview, then
`just discord-mcp shared --run` to apply. The mode switch reads the existing
`discord-token` entry in `${BOKU_HOME:-$HOME/.boku}/discord-mcp/secrets`.
Any token in the Codex entry must match. It records the selected Boku path so a user service
started outside an interactive shell and the stdio fallback read the same
entry. Direct Claude or Cursor copies must use the same credential.

Exit Claude Code sessions before changing modes. The command enables the
service after the health response reports the ready systemd invocation. It
then sets the three clients to `http://127.0.0.1:8123/mcp`. Reopen existing
agent sessions to pick up the new transport. The HTTP endpoint is for the
local machine and assumes local callers are trusted. `just health` checks the
configured service and reports its endpoint.

Rerun the same command to finish an interrupted migration.
Use `just discord-mcp stdio --run` to switch back with the same stored token
and stop the service. Both modes use the same pinned Jiyuu version. The
migration updates Discord's own Codex TOML table and Claude user JSON entry
without creating plaintext backups. If Discord is inside an inline TOML
table, move it to its own `[mcp_servers.discord-mcp]` table first. Previously
created backups still need separate review or credential rotation.

## Pinned Definitions for a Disposable VM

After `just sync` on a disposable VM with a fresh home, import disabled stdio
definitions generated from the checkout's pin table. Each entry contains only
the pinned command, its arguments, and `enabled = false`. Sync keeps the
entries disabled and skips propagating them to Claude Code and Cursor.

```bash
bun -e '
  import { jiyuuMcpPins, pinnedLaunch } from "./mcp/pins.ts"
  const mcp_servers = Object.fromEntries(Object.entries(jiyuuMcpPins).map(
    ([name, pin]) => [name, { ...pinnedLaunch(pin), enabled: false }],
  ))
  console.log(JSON.stringify({ version: 1, mcp_servers }))
' | just mcp-sync --import - --run
```

Run unmodified `just health` in a fresh Zsh login. The MCP check verifies
the pinned definitions and sync state. Enabled service readiness and
authentication require a separate test on a trusted machine. Keep tokens,
session files, and workstation exports outside the disposable fixture.
See the [parity health issue](https://github.com/Unique-Divine/dotfiles/issues/209).

## Move Servers to Another Machine

Sync never creates a server's credentials, so a new machine starts with no
MCP servers. `--export` prints this machine's Codex entries, `env` included,
as JSON on stdout. `--import` merges that JSON into the other machine's Codex
config, then runs the usual union and pins, so Claude Code and Cursor get
launchers and the Jiyuu servers run their pinned releases.

```bash
# Preview over SSH. The payload travels on stdin only.
just mcp-sync --export | ssh homebox \
  'zsh -ic "cd ~/boku/dotfiles && just mcp-sync --import -"'
# Apply. --servers limits both sides; --overwrite replaces differing servers.
just mcp-sync --export --servers slack,telegram-mcp | ssh homebox \
  'zsh -ic "cd ~/boku/dotfiles && just mcp-sync --import - --run"'
```

The payload is `{"version":1,"mcp_servers":{...}}`, holding each Codex entry
as is. Treat it like the config file: don't save it, paste it, or pass it as
an argument. `just mcp-sync --export` skips the run log so the payload never
reaches it.

Import is a dry run until you add `--run`. It reports each server by name and
env key names, never values:

```text
+ add tool (env keys: OTHER, TOOL_TOKEN)
+ add ghost (env keys: none)
= unchanged slack
~ differs remote (keys: url); kept, add --overwrite to replace
! warning ghost: command no-such-mcp-command not found on this machine
! warning tool: path /nonexistent-mcp-xfer/config.json does not exist
```

A server that differs stays as it is unless you pass `--overwrite`, which
reports `~ replace <name>`. A differing `env` is listed as `env.<KEY>`. The
warnings flag a `command` missing from `PATH` and an absolute path in `args`
or `cwd` that doesn't exist, such as a config file only the first machine
has. Fix those on the new machine; the import still writes the entry. The
Codex rewrite saves the usual `before-mcp-sync` backup first.

## Writes, Logs, and Credentials

`just sync` records the MCP step in the existing run log. `just mcp-sync`
also records its own run and captures the credential-free plan as an artifact.
A preview writes logs but does not change MCP configurations.

Any rewrite of the Codex config first saves the old file to
`config.toml.before-mcp-sync-<timestamp>`. The rewrite drops comments, so sync
warns when the old file had any; they stay in the backup.

Claude writes use `claude mcp add-json --scope user` and `claude mcp remove`.
Cursor and Codex writes are atomic, private files. Directional replacements
save private backups before discarding independent definitions. Backups may
contain credentials and are not committed or automatically deleted.

All inputs are checked before applying the plan. Target changes during the
run stop further writes. Cross-platform application is not transactional;
a failure can leave completed additions in place. Fix the reported cause and
rerun. Claude replacements attempt to restore the old entry if adding fails.

The `add-json` payload can appear in the process list while Claude runs. CLI
errors from that operation omit stderr to avoid echoing credentials.

For isolated inspection, the coordinator accepts `--codex-config`,
`--claude-config`, and `--cursor-config`. Claude writes require its actual
user config; use `CLAUDE_CONFIG_DIR` for an isolated profile. To test from a
worktree without creating launcher references to that temporary checkout,
pass `--launcher-path` pointing to the stable `claude/mcp-launch.ts`.

This synchronizes local runtime settings. It does not store credentials in
the dotfiles Git repository. Do not use the standalone exporters' `--print`
option with credentials, because it includes HTTP header values.
