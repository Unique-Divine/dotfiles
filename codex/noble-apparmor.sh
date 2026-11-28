#!/usr/bin/env bash
# Enable Ubuntu Noble's scoped Bubblewrap profile when no local policy exists.
set -Eeuo pipefail

profile_name=bwrap-userns-restrict
profile_dir=/etc/apparmor.d
packaged_profile="/usr/share/apparmor/extra-profiles/$profile_name"
enabled_profile="$profile_dir/$profile_name"

needs_profile() {
  [[ -r /etc/os-release ]] || return 1
  source /etc/os-release
  [[ "${ID:-}" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] || return 1
  local restriction
  restriction="$(/usr/sbin/sysctl -n \
    kernel.apparmor_restrict_unprivileged_userns 2>/dev/null)" || return 1
  [[ "$restriction" == 1 ]] || return 1
  systemctl is-active --quiet apparmor || return 1

  local name path
  for name in "$profile_name" bwrap unpriv_bwrap; do
    for path in "$profile_dir/$name" "$profile_dir/disable/$name" \
      "$profile_dir/local/$name"; do
      [[ ! -e "$path" && ! -L "$path" ]] || return 1
    done
  done
}

case "${1:-}" in
  --needed) needs_profile; exit ;;
  --apply) needs_profile || exit 0 ;;
  *) echo "Usage: bash codex/noble-apparmor.sh --needed|--apply" >&2; exit 2 ;;
esac

sudo bash -s -- "$packaged_profile" "$enabled_profile" <<'INSTALL_PROFILE'
set -Eeuo pipefail
packaged_profile="$1"
enabled_profile="$2"
loaded_profiles="$(cat /sys/kernel/security/apparmor/profiles)"
if grep -Eq '^(bwrap|unpriv_bwrap) \(' <<<"$loaded_profiles"; then
  exit 0
fi

# Publish the complete file without overwriting a concurrent local change.
staged_profile="$(mktemp "${enabled_profile%/*}/.dotfiles-bwrap.XXXXXX")"
trap 'rm -f -- "$staged_profile"' EXIT
install -m 0644 -- "$packaged_profile" "$staged_profile"
if ! ln -T -- "$staged_profile" "$enabled_profile"; then
  [[ -e "$enabled_profile" || -L "$enabled_profile" ]]
  exit
fi
if ! apparmor_parser --add -- "$enabled_profile"; then
  if [[ "$staged_profile" -ef "$enabled_profile" ]]; then
    rm -f -- "$enabled_profile"
  fi
  exit 1
fi
printf 'i-bash: enabled Ubuntu AppArmor profile %s\n' "$enabled_profile"
INSTALL_PROFILE
