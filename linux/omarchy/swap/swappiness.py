"""Install just the local swappiness override and apply it without a reboot."""
from pathlib import Path
import re
import subprocess

source = Path(__file__).with_name("99-userbox-swappiness.conf")
target = Path("/etc/sysctl.d") / source.name
data = source.read_text()
settings = [line for line in data.splitlines() if line and not line.startswith("#")]
if len(settings) != 1 or not re.fullmatch(r"vm\.swappiness = [0-9]{1,3}", settings[0]):
  raise SystemExit("Expected one vm.swappiness setting")
value = int(settings[0].split()[-1])
if value > 200:
  raise SystemExit("Swappiness must be between 0 and 200")
with target.with_suffix(".tmp").open("x") as tmp:
  tmp.write(data)
  tmp_path = Path(tmp.name)
tmp_path.chmod(0o644)
tmp_path.replace(target)
subprocess.run(["/usr/bin/sysctl", "-p", target], check=True)
if int(Path("/proc/sys/vm/swappiness").read_text()) != value:
  raise SystemExit("Swappiness readback failed")
