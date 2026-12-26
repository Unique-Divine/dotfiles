#!/usr/bin/env bash
# Keep Stark and interactive shells on the same pinned Grok YOLO build.
set -Eeuo pipefail
revision=3d59666b541a9254345f133dcc9d873d5b8eb0b3
root="$(cd "$(dirname "$0")/.." && pwd -P)"
bin="$HOME/.local/bin"
fork="$HOME/.local/share/grok-yolo/grok"

matches() {
  local version
  [[ -x "$1" ]] || return 1
  version="$(GROK_HOME="$HOME/.grok-yolo" GROK_DISABLE_AUTOUPDATER=1 "$1" --version)" || return 1
  [[ "${version% \[stable\]}" == "grok 1.0.45 (${revision:0:12})" ]]
}

build_fork() (
  set -e
  mkdir -p "$(dirname "$fork")"
  work="$(mktemp -d "$(dirname "$fork")/build.XXXXXXXX")"
  trap 'rm -rf "$work"' EXIT
  git init -q "$work"
  cd "$work"
  git fetch --depth=1 https://github.com/Unique-Divine/grok-build.git "$revision"
  git checkout -q --detach "$revision"
  if command -v protoc >/dev/null; then
    export PROTOC="${PROTOC:-$(command -v protoc)}"
  fi
  # The fork targets Neoverse V2. Oryon lacks its SVE instructions.
  if [[ "$(uname -sm)" == "Linux aarch64" ]]; then
    export RUSTFLAGS="${RUSTFLAGS:-} -C target-cpu=generic -C force-unwind-tables=yes"
    export CARGO_PROFILE_RELEASE_OPT_LEVEL="${CARGO_PROFILE_RELEASE_OPT_LEVEL:-1}"
  fi
  CARGO_INCREMENTAL=0 CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}" cargo build --locked --release -p xai-grok-pager-bin --target-dir target
  matches target/release/xai-grok-pager || { echo "Unexpected Grok fork build" >&2; exit 1; }
  mv -fT target/release/xai-grok-pager "$fork"
)

case "${1:---check}" in
  --run)
    if ! matches "$fork"; then
      build_fork
    fi
    mkdir -p "$bin"
    for name in grok grok-yolo; do
      if [[ -L "$bin/$name" && "$bin/$name" -ef "$root/bin/grok" ]]; then
        continue
      fi
      ln --backup=numbered -sfnT "$root/bin/grok" "$bin/$name"
    done
    # Remove only the legacy dotfiles pin and its fork alias. Never follow
    # the alias into the installed fork directory.
    tools="${MISE_DATA_DIR:-$HOME/.local/share/mise}/installs/grok"
    if [[ -d "$tools/1.0.77" || -L "$tools/yolo" ]]; then
      if [[ -L "$tools/yolo" && "$tools/yolo" -ef "$HOME/.local/share/grok-yolo/mise" ]]; then
        unlink "$tools/yolo"
      fi
      if [[ -d "$tools/1.0.77" ]]; then
        mise uninstall grok@1.0.77
      fi
      mise reshim
      hash -r
    fi
    ;;
  --check) ;;
  *) echo "Usage: bash grok/native.sh [--check|--run]" >&2; exit 2 ;;
esac

if ! matches "$fork"; then
  echo "Missing or outdated Grok YOLO. Run just grok-install." >&2
  exit 1
fi
for name in grok grok-yolo; do
  path="$(command -v "$name" || true)"
  if [[ ! "$bin/$name" -ef "$root/bin/grok" || ! "$path" -ef "$bin/$name" ]]; then
    echo "$name resolves to ${path:-nothing}. Check PATH and run just grok-install." >&2
    exit 1
  fi
done
