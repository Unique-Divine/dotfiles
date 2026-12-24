import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("prune_mori.py").resolve()


@unittest.skipUnless(sys.platform == "linux", "requires Linux executable locking")
class PruneMoriTest(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.root = self.home / ".local/share/mise/installs/github-unique-divine-jiyuu"
        for name in ("0.9.9", "0.15.1", "0.15.2", "0.16.0", "custom"):
            folder = self.root / name
            folder.mkdir(parents=True)
            shutil.copy("/bin/sleep", folder / "mori")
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
else:
    with open("calls", "a") as log:
        print(*sys.argv[1:], file=log)
"""
        )
        mise.chmod(0o755)

    def prune(self, selected: str = "0.15.2") -> list[str]:
        (self.home / "selected").unlink(missing_ok=True)
        (self.home / "selected").symlink_to(self.root / selected / "mori")
        subprocess.run(
            [sys.executable, "-I", SCRIPT],
            cwd=self.home,
            env={"HOME": str(self.home), "PATH": str(self.home)},
            check=True,
        )
        calls = self.home / "calls"
        if not calls.exists():
            return []
        lines = calls.read_text().splitlines()
        calls.unlink()
        return lines

    def test_only_idle_older_release_is_uninstalled(self) -> None:
        daemon = self.root / "0.15.1/mori"
        with subprocess.Popen([daemon, "30"], env={"HOME": str(self.home)}) as proc:
            try:
                self.assertEqual(
                    self.prune(), ["uninstall github:Unique-Divine/jiyuu@0.9.9"]
                )
                self.assertIsNone(proc.poll())
            finally:
                proc.terminate()
        self.assertEqual((self.root / "0.9.9/mori").read_bytes(), daemon.read_bytes())
        self.assertIn("uninstall github:Unique-Divine/jiyuu@0.15.1", self.prune())

    def test_disagreement_with_latest_keeps_everything(self) -> None:
        self.assertEqual(self.prune("0.15.1"), [])
