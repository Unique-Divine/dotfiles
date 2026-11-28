#!/usr/bin/env bash
# Enable Ubuntu Noble's scoped Bubblewrap profile when no local policy exists.
set -Eeuo pipefail

profile_name=bwrap-userns-restrict
profile_dir=/etc/apparmor.d
packaged_profile="/usr/share/apparmor/extra-profiles/$profile_name"
enabled_profile="$profile_dir/$profile_name"
pending_profile="$profile_dir/.dotfiles-bwrap-pending"
override_stamp="${XDG_CACHE_HOME:-$HOME/.cache}/dotfiles/noble-bwrap-override"
boot_id_file=/proc/sys/kernel/random/boot_id
local_profiles=()
for name in "$profile_name" bwrap unpriv_bwrap usr.bin.bwrap; do
  local_profiles+=(
    "$profile_dir/$name" "$profile_dir/disable/$name" "$profile_dir/local/$name"
  )
done

needs_profile() {
  [[ -r /etc/os-release ]] || return 1
  source /etc/os-release
  [[ "${ID:-}" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] || return 1
  local restriction
  restriction="$(/usr/sbin/sysctl -n \
    kernel.apparmor_restrict_unprivileged_userns 2>/dev/null)" || return 1
  [[ "$restriction" == 1 ]] || return 1
  systemctl is-active --quiet apparmor || return 1

  local path
  for path in "${local_profiles[@]}"; do
    if [[ "$path" == "$enabled_profile" && ! -L "$pending_profile" &&
      ! -L "$path" && "$pending_profile" -ef "$path" ]] &&
      cmp -s -- "$packaged_profile" "$pending_profile"; then
      continue
    fi
    [[ ! -e "$path" && ! -L "$path" ]] || return 1
  done
  [[ "$pending_profile" -ef "$enabled_profile" ]] && return 0
  [[ ! -f "$override_stamp" || "$(<"$override_stamp")" != "$(<"$boot_id_file")" ]]
}

activate_profile() {
  sudo bash -s -- "$packaged_profile" "$enabled_profile" "$pending_profile" \
    "${local_profiles[@]}" <<'INSTALL_PROFILE'
set -Eeuo pipefail
packaged_profile="$1"
enabled_profile="$2"
pending_profile="$3"
shift 3

exec 9>/run/dotfiles-noble-apparmor.lock
flock 9
for profile in "$@"; do
  if [[ "$profile" == "$enabled_profile" && ! -L "$pending_profile" &&
    ! -L "$profile" && "$pending_profile" -ef "$profile" ]] &&
    cmp -s -- "$packaged_profile" "$pending_profile"; then
    continue
  fi
  if [[ -e "$profile" || -L "$profile" ]]; then
    exit 0
  fi
done

loaded_profiles="$(cat /sys/kernel/security/apparmor/profiles)"
local_policy_loaded=false
if grep -Eq '^(bwrap|unpriv_bwrap|usr\.bin\.bwrap|/usr/bin/bwrap) \(' \
  <<<"$loaded_profiles"; then
  local_policy_loaded=true
fi

# A hidden hard link identifies the file as ours until activation finishes.
# This lets a concurrent or interrupted sync retry under the same lock.
[[ ! -L "$pending_profile" ]]
if [[ "$pending_profile" -ef "$enabled_profile" ]]; then
  if grep -Fxq 'bwrap (enforce)' <<<"$loaded_profiles" &&
    grep -Fxq 'unpriv_bwrap (enforce)' <<<"$loaded_profiles"; then
    unlink -- "$pending_profile"
    exit 0
  fi
else
  if "$local_policy_loaded"; then
    exit 3
  fi
  install -m 0644 -- "$packaged_profile" "$pending_profile"
  if ! ln -T -- "$pending_profile" "$enabled_profile"; then
    unlink -- "$pending_profile"
    [[ -e "$enabled_profile" || -L "$enabled_profile" ]]
    exit
  fi
fi

discard_pending() {
  if [[ ! -L "$enabled_profile" && "$pending_profile" -ef "$enabled_profile" ]] &&
    cmp -s -- "$packaged_profile" "$pending_profile"; then
    unlink -- "$enabled_profile"
  fi
  unlink -- "$pending_profile"
}
if "$local_policy_loaded"; then
  discard_pending
  exit 3
fi
if ! apparmor_parser --add -- "$enabled_profile"; then
  discard_pending
  exit 1
fi
unlink -- "$pending_profile"
printf 'i-bash: enabled Ubuntu AppArmor profile %s\n' "$enabled_profile"
INSTALL_PROFILE
}

case "${1:-}" in
  --needed) needs_profile; exit ;;
  --apply) needs_profile || exit 0 ;;
  *) echo "Usage: bash codex/noble-apparmor.sh --needed|--apply" >&2; exit 2 ;;
esac

result=0
activate_profile || result=$?
case "$result" in
  0) ;;
  3)
    # A loaded local profile can lack a matching file in /etc/apparmor.d.
    mkdir -p -- "${override_stamp%/*}"
    cp -- "$boot_id_file" "$override_stamp"
    ;;
  *) exit "$result" ;;
esac
