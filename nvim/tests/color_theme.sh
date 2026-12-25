#!/usr/bin/env bash
# Run on Omarchy with Neovim plugins installed.
set -eu
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
current="$root/.local/state/omarchy/current"
mkdir -p "$current/theme" "$root/.config"
cp -R "$(dirname "$0")/.." "$root/.config/nvim"
nvim_bin=$(command -v nvim)
if [[ "$nvim_bin" == */mise/shims/nvim ]]; then
  nvim_bin=$(mise which nvim)
fi

check_theme() {
  env -i PATH="$PATH" HOME="$root" XDG_DATA_HOME="$HOME/.local/share" \
    TEST_OMARCHY_CURRENT="$current" NVIM_BG="$1" "$nvim_bin" --headless -i NONE \
    "${@:3}" -c "lua
      if vim.g.colors_name ~= '$2' or vim.v.errmsg ~= '' then
        print('Expected $2, got', vim.g.colors_name, vim.v.errmsg)
        vim.cmd('cquit')
      end" -c qa
}

echo 'mode = "light"' > "$current/theme/colors.toml"
echo light > "$current/theme.name"
check_theme dark catppuccin-latte
check_theme dark catppuccin-latte -c 'luafile ~/.config/nvim/tests/color_theme.lua'

# Hide Omarchy only during theme setup, leaving plugin startup intact.
check_theme light onedark -c "lua
  vim.env.PATH = vim.env.HOME
  require('core.color_theme').setup()"

echo 'mode = "dark"' > "$current/theme/colors.toml"
echo dark > "$current/theme.name"
check_theme light onedark
