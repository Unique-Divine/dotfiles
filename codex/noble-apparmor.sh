#!/usr/bin/env bash
# Enable Ubuntu Noble's scoped Bubblewrap profile when no local policy exists.
set -Eeuo pipefail

profile_name=bwrap-userns-restrict
profile_dir=/etc/apparmor.d
packaged_profile="/usr/share/apparmor/extra-profiles/$profile_name"
enabled_profile="$profile_dir/$profile_name"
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
    [[ ! -e "$path" && ! -L "$path" ]] || return 1
  done
  [[ ! -f "$override_stamp" || "$(<"$override_stamp")" != "$(<"$boot_id_file")" ]]
}

activate_profile() {
  sudo bash -s -- "$packaged_profile" "$enabled_profile" \
    "${local_profiles[@]}" <<'INSTALL_PROFILE'
set -Eeuo pipefail
packaged_profile="$1"
enabled_profile="$2"
shift 2

exec 9>/run/dotfiles-noble-apparmor.lock
flock 9
for profile in "$@"; do
  if [[ -e "$profile" || -L "$profile" ]]; then
    exit 0
  fi
done

loaded_profiles="$(cat /sys/kernel/security/apparmor/profiles)"
if grep -Eq '^(bwrap|unpriv_bwrap|usr\.bin\.bwrap|/usr/bin/bwrap) \(' \
  <<<"$loaded_profiles"; then
  # The caller caches this decision for one boot.
  exit 3
fi

staged_profile="$(mktemp "${enabled_profile%/*}/.dotfiles-bwrap.XXXXXX")"
loaded=false
cleanup() {
  if "$loaded" && [[ ! "$staged_profile" -ef "$enabled_profile" ]]; then
    apparmor_parser --remove -- "$staged_profile" || true
  fi
  rm -f -- "$staged_profile"
}
trap cleanup EXIT
install -m 0644 -- "$packaged_profile" "$staged_profile"

# Activate before publishing so a failed load leaves sync free to retry.
apparmor_parser --add -- "$staged_profile" || exit 1
loaded=true
if ! ln -T -- "$staged_profile" "$enabled_profile"; then
  [[ -e "$enabled_profile" || -L "$enabled_profile" ]]
  exit
fi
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
