"""Reapply the soft limit to the application scope inherited from herdr."""
import subprocess


def systemctl(*args: str) -> str:
  return subprocess.check_output(
    ["/usr/bin/systemctl", "--user", *args], text=True, timeout=10
  ).strip()


def apply() -> None:
  unit = systemctl("whoami")
  if not unit.endswith(".scope") or unit == "init.scope":
    raise SystemExit(f"Expected a user application scope, got {unit!r}")
  systemctl("set-property", "--runtime", unit, "MemoryHigh=40G")
  high = systemctl("show", "--value", "-p", "MemoryHigh", unit)
  if high != str(40 << 30):
    raise SystemExit(f"{unit}: unexpected MemoryHigh={high}")
  print(f"{unit}: MemoryHigh=40 GiB")


if __name__ == "__main__":
  apply()
