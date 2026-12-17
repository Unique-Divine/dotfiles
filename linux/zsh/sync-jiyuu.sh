#!/usr/bin/env bash
set -Eeuo pipefail

: "${REPO:?REPO must point to the directory containing boku}"

boku_dir="$REPO/boku"
jiyuu_dir="$boku_dir/jiyuu"
dotfiles_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"

# Log this step to the Boku run log; it does nothing if the writer is off.
# shellcheck source=../../runlog/runlog.sh
source "$dotfiles_dir/runlog/runlog.sh" || true
if ! declare -F runlog_start >/dev/null; then
  runlog_start() { :; }
  runlog_event() { :; }
  runlog_step() { shift; "$@"; }
  runlog_end() { :; }
fi
if ! declare -F runlog_trap_signals >/dev/null; then
  runlog_trap_signals() {
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
  }
fi
runlog_start sync-jiyuu
trap 'runlog_end $?' EXIT
runlog_trap_signals

fail() {
  echo "sync-jiyuu: $*" >&2
  runlog_event error code=sync-jiyuu-failed msg="$*"
  exit 1
}

if ! git -C "$boku_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "Boku checkout is unavailable at $boku_dir"
fi

if [[ ! -e "$jiyuu_dir/.git" ]]; then
  runlog_step submodule-sync git -C "$boku_dir" submodule sync -- jiyuu
  runlog_step submodule-update \
    git -C "$boku_dir" submodule update --init --recursive -- jiyuu
fi

if [[ ! -e "$jiyuu_dir/.git" ]] || ! git -C "$jiyuu_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "Jiyuu is not a Git checkout at $jiyuu_dir"
fi

# Submodule update uses Boku's index. Skip a clean detached checkout at that
# pin on the first sync and every subsequent sync.
if ! git -C "$jiyuu_dir" symbolic-ref -q HEAD >/dev/null &&
  git -C "$boku_dir" rev-parse --verify :jiyuu >/dev/null 2>&1 &&
  git -C "$boku_dir" diff --quiet --ignore-submodules=none -- jiyuu; then
  runlog_event step name=git_mf msg="skipped: Jiyuu is at the Boku pin"
else
  merge_status=0
  (cd "$jiyuu_dir" && runlog_step git_mf "$dotfiles_dir/bin/git_mf" main) \
    || merge_status=$?
  case "$merge_status" in
    0) ;;
    2|3|4|5)
      echo "sync-jiyuu: left Jiyuu as it is (see above); continuing" >&2
      runlog_event warn code=jiyuu-left-as-is msg="git_mf exited $merge_status"
      ;;
    *) fail "merging origin/main into Jiyuu failed (exit $merge_status)" ;;
  esac
fi

if [[ ! -f "$jiyuu_dir/gh-rev/Cargo.toml" ]]; then
  fail "Jiyuu does not contain gh-rev/Cargo.toml"
fi
