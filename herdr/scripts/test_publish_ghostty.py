import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import ghostty_inputs as inputs
import publish_ghostty as publisher


class GhosttyReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_fingerprint_tracks_patches_and_source_across_checkouts(self):
        source = self.root / "libghostty-vt"
        source.mkdir()
        patches = self.root / "patches/libghostty-vt"
        patches.mkdir(parents=True)
        (self.root / "libghostty-vt.vendor.json").write_bytes(b"{}")
        version = source / "VERSION"
        version.write_bytes(b"1\n")
        original = inputs.fingerprint(self.root)
        version.write_bytes(b"1\r\n")
        for folder in (".zig-cache", "zig-out", "zig-pkg"):
            (source / folder).mkdir()
            (source / folder / "temp").write_bytes(b"ignored")
        (self.root / inputs.PIN.name).write_bytes(b"{}")
        self.assertEqual(original, inputs.fingerprint(self.root))
        (patches / "local.patch").write_bytes(b"new")
        patched = inputs.fingerprint(self.root)
        self.assertNotEqual(original, patched)
        version.write_bytes(b"2\n")
        self.assertNotEqual(patched, inputs.fingerprint(self.root))

    def test_active_inventory_matches_patch_files(self):
        index = (inputs.VENDOR / "libghostty-vt.patches.md").read_text()
        listed = [line.split("`")[1] for line in index.splitlines()
                  if line.startswith("patch: ")]
        actual = [p.relative_to(inputs.VENDOR.parent).as_posix()
                  for p in (inputs.VENDOR / "patches/libghostty-vt").glob("*.patch")]
        self.assertCountEqual(listed, actual)

    def test_monthly_matrix(self):
        builds = publisher.matrix(True)["include"]
        self.assertEqual(len(builds), 4)
        self.assertTrue(all("-linux-" in b["target"] for b in builds))

    def test_collect_windows_from_cargo_out_dir(self):
        target = "x86_64-pc-windows-msvc"
        build = self.root / target / "debug/build/ghostty-vt-123/out/zig-out/lib"
        build.mkdir(parents=True)
        (build / "ghostty-vt-static.lib").write_bytes(b"archive")
        assets = self.root / "out"
        publisher.collect(target, self.root, assets)
        name = f"{target}-ghostty-vt-static.lib"
        self.assertEqual((assets / name).read_bytes(), b"archive")
        self.assertEqual((assets / f"{target}.sha256").read_text(),
                         f"{hashlib.sha256(b'archive').hexdigest()}  {target}")

    def test_assemble_and_validate_pin(self):
        version = "v1.3.2-ud.1"
        provenance = {"commit": "a" * 40}
        (self.root / "LICENSES.txt").write_text("notices")
        with self.assertRaises(ValueError):
            publisher.assemble(version, self.root, provenance)
        for build in publisher.matrix(False)["include"]:
            target = build["target"]
            path = self.root / f"{target}-{publisher.archive_name(target)}"
            path.write_bytes(b"!<arch>\n" + target.encode())
            (self.root / f"{target}.sha256").write_text(f"{publisher.sha256(path)}  {target}")
        first, second = sorted(self.root.glob("*.a"))[:2]
        a, b = first.read_bytes(), second.read_bytes()
        first.write_bytes(b)
        second.write_bytes(a)
        with self.assertRaisesRegex(ValueError, "differs from tested build"):
            publisher.assemble(version, self.root, provenance)
        first.write_bytes(a)
        second.write_bytes(b)
        publisher.assemble(version, self.root, provenance)
        pin = json.loads((self.root / inputs.PIN.name).read_bytes())
        self.assertTrue(inputs.check_pin(pin))
        self.assertEqual(json.loads((self.root / "provenance.json").read_bytes()),
                         provenance)
        sums = (self.root / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(len(sums), 10)
        for line in sums:
            checksum, asset = line.split()
            digest = hashlib.sha256((self.root / asset).read_bytes())
            self.assertEqual(checksum, digest.hexdigest())
        pin["fingerprint"] = "0" * 64
        self.assertFalse(inputs.check_pin(pin))
        del pin["targets"][target]
        with self.assertRaises(ValueError):
            inputs.check_pin(pin)


if __name__ == "__main__":
    unittest.main()
