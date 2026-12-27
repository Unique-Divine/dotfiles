import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import install_libghostty_vt as installer


class InstallTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.release = root / "v1.0.0"
        self.release.mkdir()
        self.target = "aarch64-unknown-linux-gnu"
        self.asset = self.release / f"{self.target}-libghostty-vt.a"
        self.asset.write_bytes(b"linux")
        self.pin = {
            "version": self.release.name,
            "targets": {self.target: hashlib.sha256(b"linux").hexdigest()},
        }
        for context in (
            patch.object(installer, "RELEASES", root.as_uri() + "/"),
            patch.object(installer, "cache_root", return_value=root / "cache"),
            patch.dict(os.environ, {}, clear=True),
        ):
            context.start()
            self.addCleanup(context.stop)

    def install(self, force=False):
        return installer.install(self.pin, self.target, force)

    def test_cache_repair_and_failed_force_preserve_verified_archive(self):
        archive = self.install()
        archive.write_bytes(b"corrupt")
        self.assertEqual(self.install().read_bytes(), b"linux")
        self.asset.write_bytes(b"wrong target")
        self.assertEqual(self.install().read_bytes(), b"linux")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.install(force=True)
        self.assertEqual(archive.read_bytes(), b"linux")

    def test_offline_only_accepts_verified_hits(self):
        for key in ("CARGO_NET_OFFLINE", "LIBGHOSTTY_VT_OFFLINE"):
            archive = self.install()
            with patch.dict(os.environ, {key: "true"}):
                self.assertEqual(self.install(), archive)
                with self.assertRaisesRegex(ValueError, "offline"):
                    self.install(force=True)
                archive.write_bytes(b"bad")
                with self.assertRaisesRegex(ValueError, "offline"):
                    self.install()
                archive.unlink()
                with self.assertRaisesRegex(ValueError, "offline"):
                    self.install()

    def test_cargo_offline_args_prevent_download_on_miss(self):
        with patch.object(installer, "urlopen") as download:
            for args in (
                [b"--offline"], [b"--frozen"], [b"--config", b"net.offline = true"],
                [b"--config=net.offline=true"],
            ):
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, "offline"):
                    installer.install(self.pin, self.target, False,
                                      offline_mode=installer.offline_args(args))
            download.assert_not_called()
        self.assertFalse(installer.offline_args([b"--", b"--offline"]))
        self.assertFalse(installer.offline_args([
            b"--config=net.offline=true", b"--config", b"net.offline=false",
        ]))

    def test_windows_uses_its_own_pin_and_archive_name(self):
        self.install()
        self.target = "x86_64-pc-windows-msvc"
        self.pin["targets"][self.target] = hashlib.sha256(b"windows").hexdigest()
        asset = self.release / f"{self.target}-ghostty-vt-static.lib"
        asset.write_bytes(b"linux")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.install()
        asset.write_bytes(b"windows")
        archive = self.install()
        self.assertEqual(archive.name, "ghostty-vt-static.lib")
        self.assertEqual(archive.parent.name, self.target)
        self.assertEqual(archive.read_bytes(), b"windows")

    def test_concurrent_installers_share_one_download(self):
        with patch.object(installer, "urlopen", wraps=installer.urlopen) as download:
            with ThreadPoolExecutor(max_workers=4) as pool:
                archives = list(pool.map(self.install, [False] * 4))
            self.assertEqual(len(set(archives)), 1)
            download.assert_called_once()
