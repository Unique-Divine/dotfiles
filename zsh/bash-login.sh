# Sourced by the stock Bash login profile after the user's PATH setup.
_dotfiles_bun_bin="${BUN_INSTALL_BIN:-${BUN_INSTALL:-$HOME/.bun}/bin}"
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
