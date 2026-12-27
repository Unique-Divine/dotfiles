#!/usr/bin/env bash

[[ $- == *i* ]] || return

if ! shopt -q login_shell; then
  [[ ! -r "$HOME/.cargo/env" ]] || . "$HOME/.cargo/env"
  [[ ! -r "$HOME/.config/dotfiles/bash-login.sh" ]] ||
    . "$HOME/.config/dotfiles/bash-login.sh"
fi

if [[ -n "${DOTFILES:-}" ]]; then
  . "$DOTFILES/linux/bash/interactive-env.sh"
fi

if [[ -r "$DOTFILES/linux/bash/ssh-agent.sh" ]]; then
  . "$DOTFILES/linux/bash/ssh-agent.sh"
  ssh_auto_setup || :
fi

# Keep the newest copy of each command. Shells only append to the history file.
# Needs ble.sh, which stores one command per line. Plain Bash can write a
# multi-line command as raw lines that must stay together.
_dotfiles_dedupe_history() {
  local inode size tmp old lock state="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles"
  [[ -s ${HISTFILE:-} ]] || return 0
  # One cleanup at a time, or the second could replace what the first recovers.
  mkdir -p "$state" && exec {lock}>"$state/history-dedupe.lock" || return
  flock "$lock"
  exec {old}<"$HISTFILE"
  read -r inode size < <(stat -Lc '%i %s' "/dev/fd/$old")
  if tmp=$(mktemp "$HISTFILE.XXXXXX") &&
    head -c "$size" "$HISTFILE" | LC_ALL=C awk '{ line[NR] = $0; last[$0] = NR }
      END { for (i = 1; i <= NR; i++) if (last[line[i]] == i) print line[i] }' \
      >"$tmp" && [[ -s $tmp ]] && (( $(stat -c %s "$tmp") < size )) &&
    [[ $(stat -c %i "$HISTFILE") == "$inode" ]] && command mv -f "$tmp" "$HISTFILE"; then
    # Another pane may have been appending to the old file during the swap.
    sleep 0.1
    tail -c "+$((size + 1))" "/dev/fd/$old" >>"$HISTFILE"
  else
    command rm -f "$tmp"
  fi
  exec {old}<&- {lock}>&-
}

histedit() {
  [[ -z ${BLE_VERSION:-} ]] || _dotfiles_dedupe_history
  ${EDITOR:-vi} "$HISTFILE"
}

_dotfiles_blesh="${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/blesh"
if [[ ! -r "$_dotfiles_blesh/ble.sh" ]]; then
  _dotfiles_blesh="${XDG_DATA_HOME:-$HOME/.local/share}/blesh"
fi
if [[ -z ${BLE_VERSION:-} && -t 0 && -t 1 && -t 2 && ${TERM:-dumb} != dumb &&
  -r "$_dotfiles_blesh/ble.sh" ]] && command -v starship >/dev/null; then
  # Once a day: open panes skip by line count, so a shorter file can hide a few
  # new commands from them. Run before ble.sh reads the file.
  _dotfiles_history_stamp="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles/history-dedupe"
  if [[ $(date -r "$_dotfiles_history_stamp" +%F 2>/dev/null) != $(date +%F) ]] &&
    mkdir -p "${_dotfiles_history_stamp%/*}" && : >"$_dotfiles_history_stamp"; then
    _dotfiles_dedupe_history
  fi
  unset _dotfiles_history_stamp
  source "$_dotfiles_blesh/ble.sh" --attach=none
fi

HISTCONTROL=ignoreboth:erasedups
HISTSIZE=100000
HISTFILESIZE=100000
shopt -s histappend cmdhist

# check the window size after each command and, if necessary,
# update the values of LINES and COLUMNS.
shopt -s checkwinsize

# If set, the pattern "**" used in a pathname expansion context will
# match all files and zero or more directories and subdirectories.
#shopt -s globstar

# make less more friendly for non-text input files, see lesspipe(1)
if [[ -x /usr/bin/lesspipe ]]; then
  eval "$(SHELL=/bin/sh lesspipe)"
fi

# set variable identifying the chroot you work in (used in the prompt below)
if [ -z "${debian_chroot:-}" ] && [ -r /etc/debian_chroot ]; then
    debian_chroot=$(cat /etc/debian_chroot)
fi

# set a fancy prompt (non-color, unless we know we "want" color)
case "${TERM:-}" in
    xterm-color|*-256color) color_prompt=yes;;
esac

# uncomment for a colored prompt, if the terminal has the capability; turned
# off by default to not distract the user: the focus in a terminal window
# should be on the output of commands, not on the prompt
#force_color_prompt=yes

if [ -n "${force_color_prompt:-}" ]; then
    if [ -x /usr/bin/tput ] && tput setaf 1 >&/dev/null; then
	# We have color support; assume it's compliant with Ecma-48
	# (ISO/IEC-6429). (Lack of such support is extremely rare, and such
	# a case would tend to support setf rather than setaf.)
	color_prompt=yes
    else
	color_prompt=
    fi
fi

if [ "${color_prompt:-}" = yes ]; then
    PS1='${debian_chroot:+($debian_chroot)}\[\033[01;32m\]\u@\h\[\033[00m\]:\[\033[01;34m\]\w\[\033[00m\]\$ '
else
    PS1='${debian_chroot:+($debian_chroot)}\u@\h:\w\$ '
fi
unset color_prompt force_color_prompt

# If this is an xterm set the title to user@host:dir
case "${TERM:-}" in
xterm*|rxvt*)
    PS1="\[\e]0;${debian_chroot:+($debian_chroot)}\u@\h: \w\a\]$PS1"
    ;;
*)
    ;;
esac

# enable color support of ls and also add handy aliases
if [ -x /usr/bin/dircolors ]; then
    test -r ~/.dircolors && eval "$(dircolors -b ~/.dircolors)" || eval "$(dircolors -b)"
    alias ls='ls --color=auto'
    #alias dir='dir --color=auto'
    #alias vdir='vdir --color=auto'

    alias fgrep='fgrep --color=auto'
    alias egrep='egrep --color=auto'
fi

# colored GCC warnings and errors
#export GCC_COLORS='error=01;31:warning=01;35:note=01;36:caret=01;32:locus=01:quote=01'

# some more ls aliases
alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'

# Add an "alert" alias for long running commands.  Use like so:
#   sleep 10; alert
alias alert='notify-send --urgency=low -i "$([ $? = 0 ] && echo terminal || echo error)" "$(history|tail -n1|sed -e '\''s/^\s*[0-9]\+\s*//;s/[;&|]\s*alert$//'\'')"'

# Alias definitions.
# You may want to put all your additions into a separate file like
# ~/.bash_aliases, instead of adding them here directly.
# See /usr/share/doc/bash-doc/examples in the bash-doc package.

alias gst='git status'

# enable programmable completion features (you don't need to enable
# this, if it's already enabled in /etc/bash.bashrc and /etc/profile
# sources /etc/bash.bashrc).
if ! shopt -oq posix && [[ ! ${BASH_COMPLETION_VERSINFO+x} ]]; then
  if [ -f /usr/share/bash-completion/bash_completion ]; then
    . /usr/share/bash-completion/bash_completion
  elif [ -f /etc/bash_completion ]; then
    . /etc/bash_completion
  fi
fi

# Load the managed command even on hosts without the bash-completion loader.
_dotfiles_ud_completion="${XDG_DATA_HOME:-$HOME/.local/share}/bash-completion/completions/ud"
if [[ -r "$_dotfiles_ud_completion" ]]; then
  . "$_dotfiles_ud_completion"
fi
unset _dotfiles_ud_completion

_dotfiles_completions="${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/completions"
if [[ -r "$_dotfiles_completions/bun" ]]; then
  . "$_dotfiles_completions/bun"
fi
if command -v gocomplete >/dev/null; then
  complete -o nospace -C gocomplete go
elif [[ -r "$_dotfiles_completions/go" ]]; then
  . "$_dotfiles_completions/go"
fi
unset _dotfiles_completions
if [[ -r "$HOME/google-cloud-sdk/completion.bash.inc" ]]; then
  . "$HOME/google-cloud-sdk/completion.bash.inc"
fi

set -o vi
bind 'set bell-style none'
bind 'set completion-ignore-case on'
bind -m vi-insert '"\C-h": backward-delete-char'
bind -m vi-insert '"\C-?": backward-delete-char'
for _dotfiles_keymap in vi-insert vi-command; do
  # Terminals can send either normal or application-mode arrow sequences.
  bind -m "$_dotfiles_keymap" '"\e[A": history-search-backward'
  bind -m "$_dotfiles_keymap" '"\e[B": history-search-forward'
  bind -m "$_dotfiles_keymap" '"\eOA": history-search-backward'
  bind -m "$_dotfiles_keymap" '"\eOB": history-search-forward'
  bind -m "$_dotfiles_keymap" '"\C-p": history-search-backward'
  bind -m "$_dotfiles_keymap" '"\C-n": history-search-forward'
done
unset _dotfiles_keymap

if [[ -n ${BLE_VERSION:-} ]]; then
  if command -v fzf >/dev/null; then
    # A local adapter lets ble.sh intercept fzf's terminal redraw request.
    if [[ -r "$_dotfiles_blesh/fzf/completion.bash" ]]; then
      : "${_ble_contrib_fzf_base:=$_dotfiles_blesh/fzf}"
    fi
    ble-import integration/fzf-completion
    ble-import integration/fzf-key-bindings
  fi
elif _dotfiles_fzf_init=$(fzf --bash 2>/dev/null); then
  eval "$_dotfiles_fzf_init"
fi
unset _dotfiles_fzf_init _dotfiles_blesh

if _dotfiles_starship_init=$(starship init bash 2>/dev/null); then
  eval "$_dotfiles_starship_init"
  if [[ -n ${BLE_VERSION:-} ]]; then
    bleopt prompt_ps1_transient=always:trim
  fi
fi
unset _dotfiles_starship_init

if [[ -n ${DOTFILES:-} && -r "$DOTFILES/linux/bash/zoxide.sh" ]]; then
  . "$DOTFILES/linux/bash/zoxide.sh"
fi

if [[ -n ${BLE_VERSION:-} ]]; then
  bleopt history_share=1
  bleopt highlight_syntax= highlight_filename= highlight_variable=
  bleopt complete_auto_complete= edit_bell=
  _dotfiles_vi_keys() {
    bleopt keymap_vi_mode_show=
    # Like Zsh: Ctrl-C drops the line and returns to the newest history entry,
    # and Enter runs a recalled multi-line command.
    ble-bind -m vi_imap -f C-c discard-line
    ble-bind -m vi_nmap -f C-c discard-line
    ble-bind -m vi_imap -f C-m 'accept-line syntax'
    ble-bind -m vi_imap -f RET 'accept-line syntax'
  }
  blehook/eval-after-load keymap_vi _dotfiles_vi_keys
  # Keep Enter submitting a command selected by the prefix-search keys.
  ble-bind -m nsearch -f RET nsearch/accept-line
  ble-bind -m nsearch -f C-m nsearch/accept-line
  ble-attach
else
  _dotfiles_share_history() {
    local status=$?
    history -a
    history -n
    return "$status"
  }
  if [[ " ${PROMPT_COMMAND[*]-} " != *" _dotfiles_share_history "* ]]; then
    PROMPT_COMMAND+=(_dotfiles_share_history)
  fi
fi

# Load aliases after vendor scripts so they cannot rewrite function bodies.
if [[ -r "$DOTFILES/linux/zsh/aliases.sh" ]]; then
  . "$DOTFILES/linux/zsh/aliases.sh"
  if [[ ${BASH_ALIASES[ls]-} == eza ]]; then
    alias ll='eza -al --classify=always'
    alias l='eza --classify=always'
  fi
fi
if [[ -r "$DOTFILES/linux/bash/navigation.sh" ]]; then
  . "$DOTFILES/linux/bash/navigation.sh"
fi
if [[ -r "$HOME/.bash_aliases" ]]; then
  . "$HOME/.bash_aliases"
fi
