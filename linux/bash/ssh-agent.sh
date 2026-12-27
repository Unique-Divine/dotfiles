#!/usr/bin/env bash
#
# Load SSH keys into the shared systemd ssh-agent (systemd/ssh-agent.service;
# zshenv points SSH_AUTH_SOCK at its socket). Sourced by both interactive shells.

# Private keys to load, by file name under ~/.ssh. Each machine has only some
# of them; missing files are skipped. id_ed25519 is the Googlebox GitHub key.
ssh_identity_names=(
  personal_sb3_wsl_key
  peggyWSL
  personalSB3Key
  dieselSB3WSL_key
  id_ed25519
)

# Print the readable key files from ssh_identity_names, one per line.
ssh_identity_files() {
  local name
  for name in "${ssh_identity_names[@]}"; do
    [[ -r "$HOME/.ssh/$name" ]] && printf '%s\n' "$HOME/.ssh/$name"
  done
  return 0
}

# Add every existing key to the agent. Each key with a passphrase prompts once.
# Returns 1 if any key failed to load, after trying the rest.
ssh_setup() {
  if [[ ! -S "${SSH_AUTH_SOCK:-}" ]]; then
    printf '%s\n' >&2 "SSH agent is unavailable; run: systemctl --user start ssh-agent"
    return 1
  fi

  local identity_file rc=0
  for identity_file in "${ssh_identity_names[@]}"; do
    identity_file="$HOME/.ssh/$identity_file"
    [[ -r "$identity_file" ]] || continue
    ssh-add "$identity_file" || rc=1
  done
  return $rc
}

# Run ssh_setup once when a new terminal finds the agent empty, as after a
# reboot. Skips agent and script shells (no terminal), an agent that already
# holds keys, and machines with none of the keys. A lock keeps the panes that
# Herdr or tmux restore at the same moment from all prompting at once: the
# first shell prompts and the rest skip.
ssh_auto_setup() {
  [[ $- == *i* && -t 0 && -t 2 ]] || return 0
  [[ -z ${SSH_CONNECTION:-} && -z ${CODEX_THREAD_ID:-} ]] || return 0
  [[ ${SSH_AUTH_SOCK:-} == "${XDG_RUNTIME_DIR:-}/ssh-agent.socket" ]] || return 0
  command -v flock >/dev/null || return 0
  [[ -S "${SSH_AUTH_SOCK:-}" ]] || return 0
  # ssh-add -l exits 1 for an empty agent; 0 means keys are loaded and 2
  # means no agent answered.
  ssh-add -l >/dev/null 2>&1
  (( $? == 1 )) || return 0
  [[ -n "$(ssh_identity_files)" ]] || return 0

  local lock_file="${XDG_RUNTIME_DIR:-$HOME}/ssh-setup.lock"
  (
    trap 'exit 1' INT
    if ! flock -n 9; then
      printf '%s\n' "SSH keys are loading in another terminal; run ssh_setup here to retry." >&2
      exit 0
    fi
    # Another pane may have finished while we were checking the socket.
    ssh-add -l >/dev/null 2>&1
    (( $? == 1 )) || exit 0
    ssh_setup
  ) 9>>"$lock_file"
}
