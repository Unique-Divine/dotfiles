"""Ownership experiment for a fresh, fixture-only Linux runtime."""

import itertools
import json
import os
from pathlib import Path
import queue
import signal
import subprocess
import sys
import threading
import time
from typing import Any
import uuid

TIMEOUT = 5


class Refused(RuntimeError):
    pass


class Child:
    def __init__(
        self, argv: list[str], directory: Path, env: dict[str, str],
        terminal_fd: int | None = None,
    ):
        inherited = () if terminal_fd is None else (terminal_fd,)
        # An unreaped direct child's PID cannot be reused before pidfd_open.
        self.process = subprocess.Popen(
            argv, cwd=directory, env=env, stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, pass_fds=inherited,
        )
        assert self.process.stdin is not None and self.process.stdout is not None
        self.input = self.process.stdin
        self.stdout = self.process.stdout
        try:
            self.pidfd = os.pidfd_open(self.process.pid)
        except OSError:
            self.input.close()
            self.process.wait(timeout=TIMEOUT)
            raise
        self.output: queue.Queue[bytes] = queue.Queue()
        threading.Thread(target=self.read_output, daemon=True).start()

    def read_output(self) -> None:
        with self.stdout as stream:
            for line in stream:
                self.output.put(line)
        self.output.put(b"")

    def send(self, data: bytes) -> None:
        self.input.write(data)
        self.input.flush()

    def terminate(self) -> None:
        signal.pidfd_send_signal(self.pidfd, signal.SIGTERM)

    def dispose_fixture(self) -> None:
        try:
            if self.process.poll() is None:
                self.signal_fixture(signal.SIGTERM)
            try:
                self.process.wait(timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                self.signal_fixture(signal.SIGKILL)
                self.process.wait(timeout=TIMEOUT)
        finally:
            self.input.close()
            if self.process.returncode is not None:
                os.close(self.pidfd)

    def signal_fixture(self, sig: signal.Signals) -> None:
        try:
            signal.pidfd_send_signal(self.pidfd, sig)
        except ProcessLookupError:
            pass


class Provider:
    def __init__(self, child: Child):
        self.child = child
        self.request_ids = itertools.count()
        self.events: list[dict[str, Any]] = []

    def send(self, message: dict[str, Any]) -> None:
        self.child.send(json.dumps(message).encode() + b"\n")

    def receive(self, deadline: float) -> dict[str, Any]:
        try:
            line = self.child.output.get(
                timeout=max(0, deadline - time.monotonic())
            )
        except queue.Empty as error:
            raise Refused("provider timed out") from error
        if not line:
            raise Refused("provider disconnected")
        return json.loads(line)

    def request(
        self, method: str, params: dict[str, Any], deadline: float | None = None
    ) -> dict[str, Any]:
        request_id = next(self.request_ids)
        self.send({"id": request_id, "method": method, "params": params})
        if deadline is None:
            deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            message = self.receive(deadline)
            if message.get("id") == request_id:
                if "error" in message:
                    raise Refused(f"{method} refused: {message['error']}")
                return message["result"]
            self.events.append(message)
        raise Refused(f"{method} timed out")

    def settle_interrupt(self, thread_id: str, turn_id: str) -> None:
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            message = self.events.pop(0) if self.events else self.receive(deadline)
            params = message.get("params", {})
            turn = params.get("turn", {})
            if (
                message.get("method") == "turn/completed"
                and params.get("threadId") == thread_id
                and turn.get("id") == turn_id
            ):
                if turn.get("status") != "interrupted":
                    raise Refused("target turn did not settle as interrupted")
                return
        raise Refused("target interrupt did not settle")


class Owner:
    """The only writer to either child. The fixture shell has no command input."""

    def __init__(self, provider: Provider, shell: Child, thread_id: str):
        self._provider = provider
        self._shell = shell
        self._identity = (uuid.uuid4(), thread_id)
        self._turn: str | None = None
        self._admission = threading.Lock()
        self._sealed = False

    @property
    def identity(self) -> tuple[uuid.UUID, str]:
        return self._identity

    def start_turn(self, text: str) -> str:
        with self._admission:
            if self._sealed or self._turn is not None:
                raise Refused("turn admission is closed")
            # A lost response might mean the turn started. Never admit another.
            self._sealed = True
            result = self._provider.request("turn/start", {
                "threadId": self.identity[1],
                "input": [{"type": "text", "text": text, "text_elements": []}],
            })
            self._turn = result["turn"]["id"]
            self._sealed = False
            return self._turn

    def end(self, identity: tuple[uuid.UUID, str], turn_id: str) -> None:
        with self._admission:
            if identity != self.identity or not turn_id or turn_id != self._turn:
                raise Refused("runtime, native thread, or turn mismatch")
            if self._sealed:
                raise Refused("runtime is sealed")
            self._sealed = True
        _, thread_id = identity
        self._provider.request("turn/interrupt", {
            "threadId": thread_id, "turnId": turn_id,
        })
        self._provider.settle_interrupt(thread_id, turn_id)
        detached = self._provider.request("thread/unsubscribe", {
            "threadId": thread_id,
        })
        if detached.get("status") != "unsubscribed":
            raise Refused("original thread subscription was not confirmed")
        deadline = time.monotonic() + TIMEOUT
        while self._provider.request("thread/loaded/list", {}, deadline)["data"]:
            if time.monotonic() >= deadline:
                raise Refused("provider is still hosting a thread")
            time.sleep(0.02)
        # The private stdio owner is the only source of replacement requests.
        child = self._provider.child
        child.input.close()
        if child.process.wait(timeout=TIMEOUT) != 0:
            raise Refused("provider did not exit cleanly")
        if self._shell.process.poll() is not None:
            raise Refused("original parked shell is gone")
        self._shell.send(b"close\n")
        if (
            self._shell.process.wait(timeout=TIMEOUT) != 0
            or self._shell.output.get(timeout=TIMEOUT) != b"closed\n"
        ):
            raise Refused("original shell did not acknowledge close")


def fixture_owner(codex: str, directory: Path, terminal_fd: int) -> Owner:
    """Start both children ourselves. There is no attach-to-PID or pane path."""
    if (
        sys.platform != "linux"
        or not hasattr(os, "pidfd_open")
        or not hasattr(signal, "pidfd_send_signal")
    ):
        raise Refused("Linux pidfds are required")
    env = {
        "PATH": os.defpath, "CODEX_HOME": str(directory),
        "XDG_CONFIG_HOME": str(directory), "TERM": "dumb",
        "OPENAI_BASE_URL": "http://127.0.0.1:9/v1",
    }
    provider = Provider(Child(
        [codex, "app-server", "--listen", "stdio://",
         "-c", "thread_unload_delay_secs=1"],
        directory, env,
    ))
    try:
        provider.request("initialize", {
            "clientInfo": {"name": "herdr-ownership-test", "version": "0"},
        })
        provider.send({"method": "initialized"})
        thread = provider.request("thread/start", {"ephemeral": True})["thread"]
        thread_id = thread["id"]
        if not thread_id or thread_id != thread.get("sessionId"):
            raise Refused("provider did not confirm the native root thread")
        shell = Child(
            ["/bin/sh", "-c",
             'printf "parked\\n"; IFS= read -r control && '
             '[ "$control" = close ] && printf "closed\\n"'],
            directory, env, terminal_fd,
        )
        try:
            if shell.output.get(timeout=TIMEOUT) != b"parked\n":
                raise Refused("original shell did not confirm it was parked")
            return Owner(provider, shell, thread_id)
        except BaseException:
            shell.dispose_fixture()
            raise
    except BaseException:
        provider.child.dispose_fixture()
        raise
