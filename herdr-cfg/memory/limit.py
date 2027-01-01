"""Reapply the soft limit to the application scope inherited from herdr."""
import subprocess

# Soft limit for the whole server scope, including its panes and file cache.
# Linux can throttle allocations above this value. Other apps can still
# cause system-wide pressure before the scope reaches it.
HIGH_GIB = 56


def systemctl(*args: str) -> str:
  return subprocess.check_output(
    ["/usr/bin/systemctl", "--user", *args], text=True, timeout=10
  ).strip()


def apply() -> None:
  unit = systemctl("whoami")
  if not unit.endswith(".scope") or unit == "init.scope":
    raise SystemExit(f"Expected a user application scope, got {unit!r}")
  systemctl("set-property", "--runtime", unit, f"MemoryHigh={HIGH_GIB}G")
  high = systemctl("show", "--value", "-p", "MemoryHigh", unit)
  if high != str(HIGH_GIB << 30):
    raise SystemExit(f"{unit}: unexpected MemoryHigh={high}")
  print(f"{unit}: MemoryHigh={HIGH_GIB} GiB")


if __name__ == "__main__":
  apply()
