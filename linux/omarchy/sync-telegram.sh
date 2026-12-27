#!/usr/bin/env bash
set -euo pipefail

# Omarchy ARM ships Telegram 7.4 linked to JPEG XL 0.12 alongside 0.13.
# Keep 0.12 private to the desktop launcher until the mirror rebuilds Telegram.
[[ $(uname -m) == aarch64 ]] || exit 0
lib="$HOME/.local/lib/telegram-jxl"
app=org.telegram.desktop.desktop
launcher="${XDG_DATA_HOME:-$HOME/.local/share}/applications/$app"
marker='# Managed by dotfiles/linux/omarchy/sync-telegram.sh'
if [[ -e $launcher ]] && ! grep -Fxq "$marker" "$launcher"; then
  echo "Keeping custom launcher $launcher" >&2
  exit 0
fi

deps=$(ldd /usr/bin/Telegram)
if [[ $deps != *'libjxl.so.0.12 => not found'* ]]; then
  rm -f "$launcher"
  exit 0
fi

if [[ ! -f $lib/libjxl.so.0.12 ]]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/jxl" \
    https://conda.anaconda.org/conda-forge/linux-aarch64/libjxl-0.12.0-h7a31cfc_4.conda
  sha=326fd804865f720cab65b4c243a9832bfb695dae37c53d90f90f777998372107
  echo "$sha  $tmp/jxl" | sha256sum -c -
  mkdir -p "$lib"
  bsdtar -xOf "$tmp/jxl" 'pkg-*.tar.zst' |
    bsdtar -xf - -C "$lib" --strip-components 1 'lib/libjxl*.so.0.12*'
fi

mkdir -p "$(dirname "$launcher")"
{
  echo "$marker"
  sed -e "s|^Exec=Telegram |Exec=env \"LD_LIBRARY_PATH=$lib\" /usr/bin/Telegram |" \
    -e 's/^DBusActivatable=true/DBusActivatable=false/' \
    "/usr/share/applications/$app"
} > "$launcher"
