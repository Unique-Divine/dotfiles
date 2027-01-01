"""Provision two 16 GiB swap areas on an Omarchy laptop. Default to inspection."""
import argparse
import os
from pathlib import Path
import shutil
import stat
import subprocess

GIB = 1 << 30
SIZE = 16 * GIB
ROOT = Path("/swap/overflow")
WORK = Path("/w/.swap/overflow")
MAPPER = Path("/dev/mapper/ud_work_swap")
UNITS = ("swap-overflow.swap", "work-swap.service")
SOURCE = Path(__file__).resolve().parent
SYSTEM = Path("/etc/systemd/system")


def run(*args: str | Path) -> str:
  return subprocess.check_output(args, text=True).strip()


def require(ok: bool, reason: str) -> None:
  if not ok:
    raise SystemExit(reason)


def inspect() -> None:
  print(run("swapon", "--show"))
  print(run("df", "-hT", "/", "/w"))
  require(run("findmnt", "-nro", "FSTYPE", "-M", "/") == "btrfs",
          "Expected Btrfs on /")
  device = run("findmnt", "-nro", "SOURCE", "-M", "/").split("[")[0]
  require(run("lsblk", "-dnro", "TYPE", device) == "crypt",
          "Expected an encrypted root device")
  require(run("findmnt", "-nro", "FSTYPE", "-M", "/w") == "ext4",
          "Expected a distinct ext4 mount at /w")
  run("systemctl", "is-active", "w.mount")
  run("systemd-analyze", "verify", "/run/systemd/generator/w.mount",
      *(SOURCE / name for name in UNITS))


def verify() -> None:
  for name in UNITS:
    require((SYSTEM / name).read_bytes() == (SOURCE / name).read_bytes(),
            f"Installed unit differs from dotfiles: {name}")
    run("systemctl", "is-enabled", name)
    run("systemctl", "is-active", name)
  swaps = {}
  for line in Path("/proc/swaps").read_text().splitlines()[1:]:
    path, _, size, _, priority = line.split()
    swaps[Path(path).resolve()] = (int(size) * 1024, int(priority))
  for path, priority in ((ROOT, 50), (MAPPER, 10)):
    size, actual = swaps.get(path.resolve(), (0, -1))
    require(size == SIZE - os.sysconf("SC_PAGE_SIZE") and actual == priority,
            f"Expected 16 GiB swap at priority {priority}: {path}")
  require(run("lsblk", "-dnro", "TYPE", MAPPER) == "crypt",
          "Expected encrypted work swap")
  print("Both 16 GiB swap areas are active and enabled at boot.")


def preflight() -> None:

  for path in (ROOT.parent, WORK.parent, MAPPER, *(SYSTEM / n for n in UNITS)):
    require(not os.path.lexists(path), f"Existing path, inspect before retry: {path}")
  for mount in ("/", "/w"):
    require(shutil.disk_usage(mount).free >= SIZE + 8 * GIB,
            f"Need 24 GiB free on {mount} to leave 8 GiB after allocation")


def install() -> None:
  require(os.geteuid() == 0, "Run --apply as root")
  os.umask(0o077)
  # /w belongs to the desktop user. Pin the root-owned directory against
  # renames before a boot service can use its backing file.
  WORK.parent.mkdir(mode=0o700)
  fd = os.open(WORK.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
  try:
    info = os.fstat(fd)
    require(info.st_uid == 0 and stat.S_IMODE(info.st_mode) == 0o700,
            "Unexpected work swap directory owner or mode")
    os.fchdir(fd)
    with Path(WORK.name).open("xb") as file:
      os.posix_fallocate(file.fileno(), 0, SIZE)
    run("chattr", "+i", ".")
    require(os.path.samestat(info, WORK.parent.lstat()), "Work directory moved")
  finally:
    os.chdir("/")
    os.close(fd)

  run("btrfs", "subvolume", "create", ROOT.parent)
  run("btrfs", "filesystem", "mkswapfile", "--size", "16G", ROOT)
  run("btrfs", "inspect-internal", "map-swapfile", ROOT)
  for name in UNITS:
    with (SYSTEM / name).open("xb") as unit:
      unit.write((SOURCE / name).read_bytes())
      os.fchmod(unit.fileno(), 0o644)
  run("systemctl", "daemon-reload")
  run("systemctl", "start", *UNITS)
  run("systemctl", "enable", *UNITS)


if __name__ == "__main__":
  parser = argparse.ArgumentParser(description=__doc__)
  parser.add_argument("--apply", action="store_true")
  args = parser.parse_args()
  inspect()
  if all((SYSTEM / name).is_file() for name in UNITS):
    verify()
  else:
    preflight()
    if args.apply:
      install()
      run("sync", "-f", "/")
      inspect()
      verify()
