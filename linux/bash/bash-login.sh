#!/usr/bin/env bash
# Source after a Bash login profile's PATH setup, or early in .bashrc.
_dotfiles_bash_dir="${DOTFILES:-${REPO:-$HOME}/boku/dotfiles}/linux/bash"
[[ ! -r "$_dotfiles_bash_dir/shell-env.sh" ]] ||
  . "$_dotfiles_bash_dir/shell-env.sh"
[[ ! -r "$_dotfiles_bash_dir/workspace-temp.sh" ]] ||
  . "$_dotfiles_bash_dir/workspace-temp.sh"
if [[ -r "$_dotfiles_bash_dir/path.sh" ]]; then
  . "$_dotfiles_bash_dir/path.sh"
  _dotfiles_setup_bash_path
fi
unset _dotfiles_bash_dir
