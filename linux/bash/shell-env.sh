# Shared environment for Zsh startup and the managed Bash profile.
export REPO="${REPO:-$HOME}"
export DOTFILES="${DOTFILES:-$REPO/boku/dotfiles}"

export SKILLS="$HOME/.cursor/skills"
export EPICS="$REPO/boku/epics"
export PASSWORD_STORE_DIR="$REPO/boku/secrets"

export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$HOME/.cache}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
export XDG_STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"

export EDITOR="nvim"
export VISUAL="$EDITOR"

# The systemd user service owns one SSH agent for the user session. Each
# shell only needs its stable socket path, not a new agent process.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$UID}"
export SSH_AUTH_SOCK="${SSH_AUTH_SOCK:-${XDG_RUNTIME_DIR%/}/ssh-agent.socket}"

# Pinentry needs the terminal attached to this invocation.
# Agent and script shells get no prompt: pass decrypts from the gpg-agent
# cache or fails at once instead of hanging on pinentry. Each branch clears
# the other's variable, since both leak across a terminal started from an
# agent shell, or an agent started from a terminal.
_dotfiles_tty=
if [[ -n "${ZSH_VERSION:-}" ]]; then
  _dotfiles_tty="${TTY:-}"
elif [[ -t 0 ]]; then
  _dotfiles_tty="$(command tty)" || _dotfiles_tty=
fi
if [[ -n "$_dotfiles_tty" ]]; then
  export GPG_TTY="$_dotfiles_tty"
  unset PASSWORD_STORE_GPG_OPTS
else
  unset GPG_TTY
  export PASSWORD_STORE_GPG_OPTS="--pinentry-mode error"
fi
unset _dotfiles_tty

export HUSKY="0" # Husky hooks can get out of hand.

# Keep Claude Code on its classic renderer, which prints to the main screen, so
# tmux and Herdr copy mode can scroll chat history. The fullscreen renderer
# draws on the alternate screen and leaves no scrollback. Herdr restores
# Claude into a fresh shell, so both startup paths export this setting.
# https://github.com/Unique-Divine/dotfiles/issues/70
export CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1
