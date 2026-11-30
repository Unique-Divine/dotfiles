# Moshi Hook

`moshi-hook` is the host program for the [Moshi](https://getmoshi.app) mobile
terminal app. `just sync` runs `just moshi-install`, which installs the
pinned release on every Linux machine and keeps its systemd user service
(`moshi-hook.service`, gateway on `127.0.0.1:24543`) running.

## What Sync Does

`just moshi-install` runs [`install.ts`](install.ts) with `--run`:

1. Skip on macOS, on Windows, and on a Linux host where `systemctl --user`
   reaches no user manager.
2. Read the version of `~/.local/bin/moshi-hook`. If it is missing or differs
   from [`pin.ts`](pin.ts), download the release archive from
   `cdn.getmoshi.app`, compare its SHA-256 with the hash in `pin.ts`, check
   that the binary reports the pinned version, and replace the installed
   binary. Add the `moshi` link beside it when nothing holds that name.
3. If the service is stopped or disabled, run `moshi-hook service install`.
   If the binary was replaced under a running service, restart the service.
4. Fail unless `moshi-hook.service` is active.

A second run changes nothing and downloads nothing. `just moshi-health`
prints the same plan without changing anything and exits 1 when
`just moshi-install` has work to do.

The vendor's install script is never run, so sync does not prompt for the
first-run settings. To change them, run `moshi-hook set`.

## What Stays Manual

Sync never pairs a host and never writes agent hook configs. On a new
machine, run these yourself after the first sync:

```bash
moshi-hook host setup   # Easy Pair QR for the phone
moshi-hook install      # hook configs for Codex, Claude Code, and others
moshi-hook doctor
```

On a headless machine, the service stops at logout unless linger is on.
Sync prints a note when it is off; `loginctl enable-linger` turns it on.

## Bumping the Pin

Old releases disappear from the vendor's CDN. A stale pin fails on a
machine that still needs the download, so bump it when that happens:

1. Read the current release from
   `https://cdn.getmoshi.app/hook/latest/version.txt`.
2. In `pin.ts`, set `version` and copy the two Linux hashes from
   `https://cdn.getmoshi.app/hook/v<version>/checksums.txt`.
3. Run `just sync` on each machine.

Sync replaces any other version with the pin, including one installed by
`moshi-hook update`. Leave `moshi-hook set auto-update` at `ask` or `off`,
or the daemon and sync will keep replacing each other's version.
