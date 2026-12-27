# Machine API Recording

The recording comes from Herdr UD 0.9.11 over loopback SSH using an ephemeral
AsyncSSH client and server. Discovery checks the bridge and records the framed
executable path. The ping supplies the protocol and capabilities. The list
and missing pane exercise stdout and stderr through the real CLI during replay.

To refresh on Linux with an existing trusted, noninteractive SSH login to
localhost, run these commands from herdr/ with inherited HERDR_* variables
unset. The SSH login must see the same filesystem and user as the client.

```sh
cargo build --locked --bin herdr
python3 tests/fixtures/machine_api/record.py "${CARGO_TARGET_DIR:-target}/debug/herdr" > "$TMPDIR/exchange.json"
diff -u tests/fixtures/machine_api/exchange.json "$TMPDIR/exchange.json"
```

The recorder starts its own named server under a temporary home and replaces
the executable path. It uses fixed CLI request IDs and a synthetic missing
pane. Review the diff for private values and protocol changes before copying
the file here. Replay needs no SSH login or Python.

```sh
cargo nextest run --locked --test machine_api -E 'test(replays_recorded_ssh_exchange)'
```
