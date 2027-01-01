"""Install the generated swappiness file from stdin and apply just that key."""
from hashlib import sha256
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile

directory = Path("/etc/sysctl.d")
data = sys.stdin.read()
header = re.match(r"# Generated for ([a-z0-9]+) by linux/omarchy/swap/swappiness\.ts\n", data)
settings = [line for line in data.splitlines() if not line.startswith("#")]
if not header or len(settings) != 1 or not re.fullmatch(r"vm\.swappiness = [0-9]{1,3}", settings[0]):
  raise SystemExit("Expected a generated file with only vm.swappiness")
value = int(settings[0].split()[-1])
if value > 200:
  raise SystemExit("Swappiness must be between 0 and 200")

name = header[1]
target = directory / f"zz-{name}-swappiness.conf"
legacy = directory / f"99-{name}-swappiness.conf"
if legacy.exists():
  original = "c0c4f416c8de8f96e0bb0ed5965876c7e7915a9d52760fc6c48b48fdc7b41f2a"
  if name != "userbox" or sha256(legacy.read_bytes()).hexdigest() != original:
    raise SystemExit(f"Inspect modified file before migrating: {legacy}")
if target.exists() and not target.read_text().startswith(header[0]):
  raise SystemExit(f"Refusing to replace unmanaged file: {target}")

with NamedTemporaryFile("w", dir=directory, delete=False) as tmp:
  tmp.write(data)
  tmp_path = Path(tmp.name)
tmp_path.chmod(0o644)
tmp_path.replace(target)
subprocess.run(["/usr/bin/sysctl", "-p", target], check=True)
if int(Path("/proc/sys/vm/swappiness").read_text()) != value:
  raise SystemExit("Swappiness readback failed")
legacy.unlink(missing_ok=True)
