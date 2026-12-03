# Sourced by the stock Bash login profile after the user's PATH setup.
# Keep Bash login scratch on the workstation disk when the caller has no path.
if [[ -d /srv/workstation/tmp && -w /srv/workstation/tmp &&
    -x /srv/workstation/tmp ]]; then
  export TMPDIR="${TMPDIR:-/srv/workstation/tmp}"
fi

_dotfiles_bun_bin="${BUN_INSTALL_BIN:-${BUN_INSTALL:-$HOME/.bun}/bin}"
if [[ -z "${BUN_INSTALL_BIN:-}" ]]; then
  _dotfiles_state_home="${XDG_STATE_HOME:-}"
  if [[ "$_dotfiles_state_home" != /* ]]; then
    _dotfiles_state_home="$HOME/.local/state"
  fi
  _dotfiles_bun_path="$_dotfiles_state_home/dotfiles/bun-global-bin"
  # Bun sync records the resolved bunfig path as NUL-terminated data.
  if [[ -f "$_dotfiles_bun_path" && -r "$_dotfiles_bun_path" ]] &&
      IFS= read -r -d '' _dotfiles_configured_bun_bin < "$_dotfiles_bun_path" &&
      [[ "$_dotfiles_configured_bun_bin" == /* ]]; then
    _dotfiles_bun_bin="$_dotfiles_configured_bun_bin"
  fi
  unset _dotfiles_state_home _dotfiles_bun_path _dotfiles_configured_bun_bin
fi
if [[ -d "$_dotfiles_bun_bin" ]]; then
  case ":${PATH}:" in
    *":$_dotfiles_bun_bin:"*) ;;
    *) export PATH="$PATH:$_dotfiles_bun_bin" ;;
  esac
fi
unset _dotfiles_bun_bin

if ! command -v go >/dev/null 2>&1; then
  if [[ -n "${GOROOT:-}" ]]; then
    _dotfiles_go_bin="$GOROOT/bin"
  else
    _dotfiles_go_bin="${HOMEBREW_PREFIX:-/home/linuxbrew/.linuxbrew}/bin"
  fi
  if [[ -x "$_dotfiles_go_bin/go" ]]; then
    export PATH="$PATH:$_dotfiles_go_bin"
  fi
  unset _dotfiles_go_bin
fi
