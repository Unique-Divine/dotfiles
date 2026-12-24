import contextlib
import io
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from mise import prune_mori


@unittest.skipUnless(sys.platform == "linux", "requires Linux executable locking")
class PruneMoriTest(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.proc = self.home / "proc"
        self.proc.mkdir()
        self.root = self.home / ".local/share/mise/installs/github-unique-divine-jiyuu"
        for name in ("0.9.9", "0.15.1", "0.15.2", "0.16.0", "custom"):
            folder = self.root / name
            folder.mkdir(parents=True)
            shutil.copy(sys.executable, folder / "mori")
        (self.root / "latest").symlink_to("0.15.2")
        (self.root / "0.14.0").symlink_to("0.9.9")
        (self.root / "0.13.0").mkdir()
        (self.root / "0.13.0/mori").symlink_to("../0.9.9/mori")
        mise = self.home / "mise"
        mise.write_text(
            f"""#!{sys.executable}
import sys
from pathlib import Path
if sys.argv[1:] == ["which", "mori"]:
    print(Path("selected").resolve())
elif sys.argv[1:] == ["config", "ls", "--tracked-configs"]:
    if Path("fail").exists():
        sys.exit("private")
    if Path("tracked").exists():
        print(Path("tracked").read_text(), end="")
else:
    with open("calls", "a") as log:
        print(*sys.argv[1:], file=log)
"""
        )
        mise.chmod(0o755)

    def prune(self, selected: str = "0.15.2") -> list[str]:
        (self.home / "selected").unlink(missing_ok=True)
        (self.home / "selected").symlink_to(self.root / selected / "mori")
        env = {"HOME": str(self.home), "PATH": str(self.home)}
        output = io.StringIO()
        with (
            patch.dict(os.environ, env, clear=True),
            patch.object(prune_mori, "PROC", self.proc),
            contextlib.chdir(self.home),
            contextlib.redirect_stdout(output),
        ):
            prune_mori.main()
        self.output = output.getvalue()
        calls = self.home / "calls"
        if not calls.exists():
            return []
        lines = calls.read_text().splitlines()
        calls.unlink()
        return lines

    def test_only_idle_older_release_is_uninstalled(self) -> None:
        daemon = self.root / "0.15.1/mori"
        command = [daemon, "-I", "-S", "-c", "import time; time.sleep(30)"]
        with subprocess.Popen(command, env={"HOME": str(self.home)}) as proc:
            (self.proc / str(proc.pid)).symlink_to(f"/proc/{proc.pid}")
            try:
                self.assertEqual(
                    self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.9.9"]
                )
                self.assertIsNone(proc.poll())
            finally:
                proc.terminate()
        (self.proc / str(proc.pid)).unlink()
        self.assertEqual((self.root / "0.9.9/mori").read_bytes(), daemon.read_bytes())
        self.assertIn("uninstall github:Unique-Divine/jiyuu@0.15.1", self.prune())

    def test_disagreement_with_latest_keeps_everything(self) -> None:
        self.assertEqual(self.prune("0.15.1"), [])

    def test_client_files_protect_only_the_named_release(self) -> None:
        for name in (
            ".claude.json",
            ".claude/settings.json",
            ".claude/settings.local.json",
            ".codex/config.toml",
            ".codex/hooks.json",
            ".cursor/mcp.json",
            ".cursor/hooks.json",
        ):
            with self.subTest(name=name):
                path = self.home / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(
                    "private ${HOME}/.local/share/mise/installs/"
                    "github-unique-divine-jiyuu/0.15.1/mori hook-augment"
                )
                self.assertEqual(
                    self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.9.9"]
                )
                self.assertIn(str(path), self.output)
                self.assertIn("0.15.1", self.output)
                self.assertNotIn("private", self.output)
                path.unlink()

    def test_tracked_mise_pin(self) -> None:
        path = self.home / "another project/mise.toml"
        path.parent.mkdir()
        path.write_text('[tools]\n"github:Unique-Divine/jiyuu" = { version = "0.9.9" }')
        (self.home / "tracked").write_text(f"{path}\n")
        self.assertEqual(self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.15.1"])
        self.assertIn(str(path), self.output)
        self.assertNotIn("[tools]", self.output)
        path.unlink()
        self.assertEqual(self.prune(), [])

    def test_unreadable_client_keeps_every_release(self) -> None:
        (self.home / ".claude.json").symlink_to("missing")
        self.assertEqual(self.prune(), [])

    def test_executable_identity_even_without_kernel_lock(self) -> None:
        process = self.proc / "123"
        process.mkdir()
        (process / "exe").hardlink_to(self.root / "0.15.1/mori")
        self.assertEqual(self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.9.9"])

    def test_unreadable_exe_only_protects_live_mori(self) -> None:
        process = self.proc / "123"
        process.mkdir()
        # A loop makes stat fail even when the test runs as root.
        (process / "exe").symlink_to("exe")
        for name, state, keep in (
            ("ssh-agent", "S", False),
            ("mori", "S", True),
            ("mori", "Z", False),
        ):
            with self.subTest(name=name, state=state):
                (process / "comm").write_text(f"{name}\n")
                (process / "status").write_text(
                    f"Name:\t{name}\nState:\t{state} (test)\n"
                )
                self.assertEqual(len(self.prune()), 0 if keep else 2)

    def test_missing_exe_and_comm_do_not_block_cleanup(self) -> None:
        (self.proc / "123").mkdir()
        self.assertEqual(len(self.prune()), 2)

    def test_different_patch_version_does_not_match(self) -> None:
        (self.home / ".claude.json").write_text(
            "github-unique-divine-jiyuu/0.15.10/mori"
        )
        self.assertIn("uninstall github:Unique-Divine/jiyuu@0.15.1", self.prune())

    def test_project_hook_next_to_tracked_config(self) -> None:
        project = self.home / "project"
        (project / ".cursor").mkdir(parents=True)
        (project / ".cursor/hooks.json").write_text(str(self.root / "0.15.1/mori"))
        path = project / "mise.toml"
        path.touch()
        (self.home / "tracked").write_text(f"{path}\n")
        self.assertEqual(self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.9.9"])

    def test_failed_mise_discovery_keeps_everything(self) -> None:
        (self.home / "fail").touch()
        self.assertEqual(self.prune(), [])
        self.assertNotIn("private", self.output)
