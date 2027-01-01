# Isolate Herdr Chats and Share MCP Servers

Proposal for Unique. Only the [startup hook](../README.md#userbox-memory-budget)
is installed. No chat moved and no MCP launch command changed.

## Why a Single Chat Can Take Down the Workspace

On December 31 at 04:54 and January 1 at 13:14 Bangkok time, systemd-oomd
selected Ghostty scopes at the 90% RAM and swap threshold. Their peak memory
usage was 42.1 and 46.1 GiB respectively. The journal identifies the groups
it killed. It cannot identify which chat caused the last allocation.

On January 1 the restored server, shells, agents, and their helpers shared
one scope under `app.slice`. The user manager monitors that slice for memory
pressure and swap exhaustion. The [systemd-oomd selection rules](https://man.archlinux.org/man/systemd-oomd.8.en)
allow it to kill a leaf group or a group with `memory.oom.group=1`.
A soft limit slows growth but leaves that selection boundary intact.

## Proposed Layout

```text
app.slice
  app-ghostty-….scope        terminal client
  app-herdr.slice            MemoryHigh=40G across server and panes
    herdr-server-….scope     server and session state
    herdr-pane-….scope       shell, agent, and local helpers
    herdr-pane-….scope       next shell, agent, and local helpers
```

Give each pane terminal its own scope for its lifetime. An agent replacement
in the same shell keeps the scope. Splitting a pane creates a new scope.
This matches one chat per terminal. Two background agents launched from
one shell would still share a scope.

1. Put the 40 GiB budget on the parent slice once. Retire the current
   startup hook when switching to this layout. Keep the parent a non-leaf
   with `memory.oom.group=0`. Leave the individual scopes without hard caps.
2. In the Linux fork, start the daemon and handoff replacement through
   [systemd-run --user --scope](https://man.archlinux.org/man/systemd-run.1.en)
   with `--slice=app-herdr.slice --quiet --expand-environment=no`.
   Keep the client in its terminal. Use fresh unit names on each launch.
3. At the common [PTY spawn point](../../herdr/src/pty/backend/unix.rs),
   wrap the child command on Linux before it starts. Keep herdr's PTY.
   Pass an argument vector directly, preserve the working directory,
   environment, login behavior, and exit status. Do not add another PTY.
   Cover direct commands and restores as well as interactive shells.
   Record the unit against the terminal ID, without titles or prompt text.
4. On pane close, stop only its recorded scope after normal shell cleanup.
   If the scope dies, keep the tab and offer resume from the last saved
   session. Never automatically replay a command or tool call. If scope
   creation fails, show the failure and offer an explicit unisolated launch.

A chat can then die alone. Severe pressure can still select other leaves,
including the server or the terminal. Do not exempt the whole tree from
memory protection.

## Test Before Rollout

Use a disposable server with a private socket. Confirm distinct groups for
two chats and their children, the aggregate limit, and the server's separate
scope. Test shell job control, resize, agent detection, exit codes, detach,
restore, and handoff. Stop one test scope and confirm the sibling still
responds, the server PID stays fixed, and no helpers survive the killed
scope. This tests containment without exhausting the laptop. Keep the
feature opt-in and leave the live session alone until Unique approves both
the design and a restart.

## Reduce MCP Memory First

On January 1 around 13:46 Bangkok time, the restored scope contained
47 Telegram Python bridge processes and 47 uv launchers. Together they
accounted for about 4.2 GiB of proportional set size. This is a measurement
of the current processes, not a forecast of savings.

To reproduce the estimate, enumerate PIDs in the server scope's
`cgroup.procs` file. For Python and uv processes whose argument vectors
contain the Telegram bridge name, sum the `Pss` fields in
`/proc/PID/smaps_rollup` and divide KiB by 1,048,576. PSS divides shared
pages among their users. Compare the same number of idle chats before
and after a change. Include the service and its children in both totals.

1. Keep the existing shared [Telegram](../../systemd/telegram-mcp.service)
   and [Discord](../../systemd/mcp-discord.service) services. First test
   launching a pinned Telegram bridge directly without a resident uv
   launcher. Then test direct Streamable HTTP over the private Unix socket
   for clients that support it. Other clients need a lightweight stdio
   adapter that preserves the HTTP session protocol.
2. Next measure Notion and Slack. Share one backend per account and
   permission set where the server supports multiple clients. For Mori,
   separate shared index storage from each client's repository, revision,
   and working directory. Keep tools with per-chat write authority isolated
   until their permission boundaries can be tested.
3. Give each client its own protocol session. Keep request IDs, approvals,
   cancellation, notifications, and disconnects independent. Never attach
   several clients to one raw stdio stream. Test simultaneous requests with
   identical IDs, distinct accounts, one client disconnecting, and backend
   recovery without retrying writes. Compare peak memory and latency as
   well as idle PSS before expanding the trial.
