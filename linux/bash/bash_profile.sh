#!/usr/bin/env bash

[[ ! -r "$HOME/.profile" ]] || . "$HOME/.profile"
[[ ! -r "$HOME/.config/dotfiles/bash-login.sh" ]] ||
  . "$HOME/.config/dotfiles/bash-login.sh"

if [[ $- == *i* && -r "$HOME/.bashrc" ]]; then
  . "$HOME/.bashrc"
fi
