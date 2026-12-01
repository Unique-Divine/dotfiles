# Managed Chat End Ownership Experiment

This Linux-only fixture owns one private Codex App Server process and one
parked shell. Both are direct children pinned with pidfds before either
child can be reaped. There is no listener or attach path for an existing
pane. The model endpoint is a loopback test server, and the provider thread
is ephemeral.

```text
private stdio -> native root thread -> addressed interrupt -> matched settlement
                                                       -> unload and reap provider
                                                       -> close and reap parked shell
```

The owner binds the provider's root `Thread.id` to a fresh runtime
incarnation. Under one admission gate it checks that identity and the
requested turn, then seals admission before submitting the interrupt. A
successful request still requires a matching `turn/completed` event with
status `interrupted`. The owner then verifies provider unload and clean
process exit before using the original shell's private control pipe. The
shell inherits the fixture PTY but reads only its control pipe. It can
acknowledge close or fail. The owner has no path that releases it to read
queued terminal input. A failure leaves admission sealed.

From the dotfiles root, run the experiment against an existing Codex CLI:

```sh
python3 -B -m unittest discover -s herdr/experiments/manual_chat_end -p '*_test.py'
```

The tests hold the closing owner while its interrupt reply is outstanding,
attempt successor admission and duplicate close, and check the original
shell's exit and unread PTY input. They also exercise a disconnect after
unrelated settlement events and an exited original shell. Fixture cleanup
uses the captured pidfds, including escalation when a fixture child
ignores SIGTERM.

## Dependencies for a Live Runtime

The fixture only admits a single root turn and supplies a tool-free model
stream. A real provider may admit work internally. In Codex source
`81649b0`, the App Server's `turn_interrupt_inner` validates the expected
turn before submitting an unkeyed `Op::Interrupt`. The core session
handler can resolve that operation against its active turn at consumption,
and its mailbox can admit a successor independently. A live runtime needs
an interrupt operation that checks the expected turn while consuming the
operation in core, or a provider-supported seal that covers internal
admissions as well as all client admissions. A real successor turn racing
between request validation and consumption must survive a stale interrupt.

The parked fixture is a shell created with a private control pipe and no
release operation. Existing interactive shells and stock remote Codex
clients can admit replacement work outside this owner. A live client needs
exclusive admission from launch and a cooperative shell that parks and
closes over its original private control path. A design that releases the
shell on failure must account for input already buffered on the PTY before
restoring shell reads. Persistent transcript preservation and resume also
need validation on a later eligible head.

This experiment exposes no Herdr or Stark API.
