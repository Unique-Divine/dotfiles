#!/usr/bin/env bash

# Export the first occurrence of each candidate, in command search order.
_dotfiles_set_path() {
  local entry key
  local -A seen=()
  local -a ordered=()
  for entry in "$@"; do
    # Bash forbids empty associative keys, but an empty PATH entry is valid.
    key=":${entry}"
    [[ -z ${seen[$key]+present} ]] || continue
    seen[$key]=1
    ordered+=("$entry")
  done
  local IFS=:
  export PATH="${ordered[*]}"
}

_dotfiles_edit_path() {
  local operation=$1 entry rest=
  shift
  (( $# )) || return 0

  for entry in "$@"; do
    if [[ $entry == *:* ]]; then
      printf 'path_%s: expected one directory per argument, got %q\n' "$operation" "$entry" >&2
      return 2
    fi
  done

  local -a current=()
  # Keep empty entries, including a trailing one. They refer to the current directory.
  [[ ! -v PATH ]] || rest="$PATH:"
  while [[ -n $rest ]]; do
    current+=("${rest%%:*}")
    rest=${rest#*:}
  done

  if [[ $operation == prepend ]]; then
    _dotfiles_set_path "$@" "${current[@]}"
  else
    _dotfiles_set_path "${current[@]}" "$@"
  fi
}

# Insert a group at the front, with the first argument taking precedence.
path_prepend() { _dotfiles_edit_path prepend "$@"; }

# Add missing directories at the end, in argument order.
path_append() { _dotfiles_edit_path append "$@"; }

_dotfiles_setup_bash_path() {
  local entry configured_bun kernel=
  local brew_prefix="${HOMEBREW_PREFIX:-/home/linuxbrew/.linuxbrew}"
  local goenv_root="${GOENV_ROOT:-$HOME/.goenv}"
  local gopath="${GOPATH:-$HOME/go}"
  local bun_bin="${BUN_INSTALL_BIN:-${BUN_INSTALL:-$HOME/.bun}/bin}"
  local state_home="${XDG_STATE_HOME:-$HOME/.local/state}"
  local mason_root="${MASON_ROOT:-${MASON:-${XDG_DATA_HOME:-$HOME/.local/share}/${NVIM_APPNAME:-nvim}/mason}}"
  local -a leading=("$HOME/.local/share/mise/shims" "$HOME/.local/bin")
  local -a trailing=()

  if [[ $- == *i* ]]; then
    [[ ! -x "$brew_prefix/opt/zig@0.15/bin/zig" ]] ||
      leading+=("$brew_prefix/opt/zig@0.15/bin")
    for entry in "$HOME/.poetry/bin" "$HOME/google-cloud-sdk/bin" \
      "$HOME/.yarn/bin" "$HOME/.config/yarn/global/node_modules/.bin" "$goenv_root/bin"; do
      [[ ! -d $entry ]] || leading+=("$entry")
    done
    if [[ -z ${GOROOT:-} && -x /usr/local/go/bin/go ]]; then
      leading+=(/usr/local/go/bin)
    fi
    for entry in "${gopath%%:*}/bin" "$HOME/bin" /usr/local/bin "$DOTFILES/bin"; do
      [[ ! -d $entry ]] || leading+=("$entry")
    done
  elif [[ -d "$HOME/bin" ]]; then
    leading+=("$HOME/bin")
  fi

  # Bun sync records its global-bin directory as a NUL-terminated path.
  [[ $state_home == /* ]] || state_home="$HOME/.local/state"
  if [[ -z ${BUN_INSTALL_BIN:-} && -f "$state_home/dotfiles/bun-global-bin" ]] &&
    IFS= read -r -d '' configured_bun < "$state_home/dotfiles/bun-global-bin" &&
    [[ $configured_bun == /* ]]; then
    bun_bin=$configured_bun
  fi
  [[ ! -d $bun_bin ]] || trailing+=("$bun_bin")
  # Non-interactive shells get the Google Cloud SDK here; interactive ones
  # list it in leading above, and the first occurrence wins.
  [[ ! -d "$HOME/google-cloud-sdk/bin" ]] || trailing+=("$HOME/google-cloud-sdk/bin")

  # SSH sessions on WSL may have no Windows PATH in their inherited environment.
  if [[ -z ${WSL_DISTRO_NAME:-} && -r ${PROC_VERSION:-/proc/version} ]]; then
    read -r kernel < "${PROC_VERSION:-/proc/version}" || :
  fi
  if [[ -n ${WSL_DISTRO_NAME:-} || ${kernel,,} == *microsoft* ]]; then
    trailing+=(
      /mnt/c/Windows/system32
      /mnt/c/Windows
      /mnt/c/Windows/System32/Wbem
      /mnt/c/Windows/System32/WindowsPowerShell/v1.0
      /mnt/c/Windows/System32/OpenSSH
      "/mnt/c/Program Files/dotnet"
      "/mnt/c/Program Files/Docker/Docker/resources/bin"
      "/mnt/c/Users/${USER:-${HOME##*/}}/AppData/Local/Microsoft/WindowsApps"
    )
  fi

  path_prepend "${leading[@]}" || return
  path_append "${trailing[@]}" || return

  trailing=()
  if ! command -v go >/dev/null 2>&1; then
    local -a go_fallbacks=(/usr/local/go/bin "$goenv_root/shims" "$brew_prefix/bin")
    [[ -z ${GOROOT:-} ]] || go_fallbacks=("$GOROOT/bin")
    for entry in "${go_fallbacks[@]}"; do
      if [[ -x "$entry/go" ]]; then
        trailing+=("$entry")
        break
      fi
    done
  fi
  if [[ $- == *i* ]]; then
    for entry in "$goenv_root/shims" "$brew_prefix/bin" "$HOME/.foundry/bin"; do
      [[ ! -d $entry ]] || trailing+=("$entry")
    done
  fi
  [[ ! -d "$mason_root/bin" ]] || trailing+=("$mason_root/bin")
  path_append "${trailing[@]}"
}
