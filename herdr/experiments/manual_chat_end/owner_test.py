"""Exercise the real App Server against a loopback model fixture."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import pty
import queue
import select
import shutil
import signal
import tempfile
import threading
import unittest
from unittest.mock import patch
import uuid

from owner import Child, Refused, TIMEOUT, fixture_owner

CODEX = shutil.which("codex")


@contextmanager
def runtime():
    streaming = threading.Event()
    stop = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            if self.path != "/responses":
                self.send_error(404)
                return
            self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            event = json.dumps({
                "type": "response.created", "response": {"id": "fixture"},
            })
            self.wfile.write(f"event: response.created\ndata: {event}\n\n".encode())
            self.wfile.flush()
            streaming.set()
            stop.wait(TIMEOUT * 3)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()
        try:
            with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporary:
                directory = Path(temporary)
                (directory / "config.toml").write_text(f'''
model = "mock-model"
model_provider = "fixture"
approval_policy = "never"
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:{server.server_port}"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
''')
                master, slave = pty.openpty()
                try:
                    owner = fixture_owner(CODEX, directory, slave)
                    try:
                        yield owner, streaming, master, slave
                    finally:
                        try:
                            owner._provider.child.dispose_fixture()
                        finally:
                            owner._shell.dispose_fixture()
                finally:
                    os.close(master)
                    os.close(slave)
        finally:
            stop.set()
            server.shutdown()
            server_thread.join(TIMEOUT)


@unittest.skipUnless(CODEX and hasattr(os, "pidfd_open"), "requires Linux and Codex")
class ManagedOwnerTests(unittest.TestCase):
    def test_rejects_replacement_until_original_shell_closes(self):
        with runtime() as (owner, streaming, master, slave):
            turn_id = owner.start_turn("isolated fixture")
            self.assertTrue(streaming.wait(TIMEOUT))
            incarnation, thread_id = owner.identity
            for wrong_identity, wrong_turn in [
                ((uuid.uuid4(), thread_id), turn_id),
                ((incarnation, str(uuid.uuid4())), turn_id),
                (owner.identity, "stale turn"),
            ]:
                with self.assertRaisesRegex(Refused, "mismatch"):
                    owner.end(wrong_identity, wrong_turn)

            entered = threading.Event()
            release = threading.Event()
            failures = []
            receive = owner._provider.receive

            def pause_before_interrupt_reply(deadline):
                entered.set()
                if not release.wait(TIMEOUT):
                    raise RuntimeError("test did not release interrupt reply")
                return receive(deadline)

            owner._provider.receive = pause_before_interrupt_reply

            def end():
                try:
                    owner.end(owner.identity, turn_id)
                except Exception as error:
                    failures.append(error)

            worker = threading.Thread(target=end, daemon=True)
            worker.start()
            try:
                self.assertTrue(entered.wait(TIMEOUT))
                self.assertIsNone(owner._shell.process.poll())
                with self.assertRaisesRegex(Refused, "admission"):
                    owner.start_turn("successor")
                with self.assertRaisesRegex(Refused, "sealed"):
                    owner.end(owner.identity, turn_id)
                os.write(master, b"queued while closing\n")
            finally:
                release.set()
                worker.join(TIMEOUT * 3)
            self.assertFalse(worker.is_alive())
            self.assertEqual(failures, [])
            self.assertEqual(owner._provider.child.process.returncode, 0)
            self.assertEqual(owner._shell.process.returncode, 0)
            self.assert_tty_input(slave, b"queued while closing\n")
            with self.assertRaises(ProcessLookupError):
                owner._provider.child.terminate()
            with self.assertRaisesRegex(Refused, "admission"):
                owner.start_turn("successor after close")

    def assert_tty_input(self, slave: int, expected: bytes) -> None:
        self.assertTrue(select.select([slave], [], [], TIMEOUT)[0])
        self.assertEqual(os.read(slave, 256), expected)

    def test_refuses_close_when_original_shell_is_gone(self):
        with runtime() as (owner, streaming, _master, _slave):
            turn_id = owner.start_turn("isolated fixture")
            self.assertTrue(streaming.wait(TIMEOUT))
            owner._shell.terminate()
            self.assertEqual(owner._shell.process.wait(TIMEOUT), -signal.SIGTERM)
            with self.assertRaisesRegex(Refused, "original parked shell is gone"):
                owner.end(owner.identity, turn_id)
            with self.assertRaisesRegex(Refused, "admission"):
                owner.start_turn("successor")

    def test_refuses_shell_close_if_interrupt_does_not_settle(self):
        with runtime() as (owner, streaming, master, slave):
            turn_id = owner.start_turn("isolated fixture")
            self.assertTrue(streaming.wait(TIMEOUT))

            request = owner._provider.request
            thread_id = owner.identity[1]

            def disconnect_after_interrupt(method, params):
                result = request(method, params)
                self.assertEqual(method, "turn/interrupt")
                owner._provider.events = [
                    {"method": "turn/completed", "params": {
                        "threadId": wrong_thread,
                        "turn": {"id": wrong_turn, "status": "interrupted"},
                    }}
                    for wrong_thread, wrong_turn in [
                        (str(uuid.uuid4()), turn_id),
                        (thread_id, "stale turn"),
                    ]
                ]
                disconnected = queue.Queue()
                disconnected.put(b"")
                owner._provider.child.output = disconnected
                return result

            owner._provider.request = disconnect_after_interrupt
            os.write(master, b"queued before refusal\n")
            with self.assertRaisesRegex(Refused, "provider disconnected"):
                owner.end(owner.identity, turn_id)
            self.assertIsNone(owner._shell.process.poll())
            self.assertIsNone(owner._provider.child.process.poll())
            self.assert_tty_input(slave, b"queued before refusal\n")
            with self.assertRaisesRegex(Refused, "admission"):
                owner.start_turn("successor")

    def test_fixture_cleanup_reaps_child_that_ignores_term(self):
        child = Child(
            ["/bin/sh", "-c", 'trap "" TERM; printf "ready\\n"; read control'],
            Path.cwd(),
            {},
        )
        try:
            self.assertEqual(child.output.get(timeout=TIMEOUT), b"ready\n")
        finally:
            with patch("owner.TIMEOUT", 0.2):
                child.dispose_fixture()
        self.assertEqual(child.process.returncode, -signal.SIGKILL)
