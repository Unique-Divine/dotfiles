#!/usr/bin/env bash
# Run on Omarchy with Neovim plugins installed.
set -eu
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
current="$root/.local/state/omarchy/current"
mkdir -p "$current/theme" "$root/.config"
cp -R "$(dirname "$0")/.." "$root/.config/nvim"
config="$root/.config/nvim/appearance.toml"
nvim_bin=$(command -v nvim)
if [[ "$nvim_bin" == */mise/shims/nvim ]]; then
  nvim_bin=$(mise which nvim)
fi

check_theme() {
  env -i PATH="$PATH" HOME="$root" XDG_DATA_HOME="$HOME/.local/share" \
    TEST_OMARCHY_CURRENT="$current" NVIM_BG="$1" "$nvim_bin" --headless -i NONE \
    -c "lua if vim.g.colors_name ~= '$2' or vim.v.errmsg ~= '' then vim.cmd('cquit') end" \
    "${@:3}" -c "lua if vim.v.errmsg ~= '' then vim.cmd('cquit') end" -c qa
}

echo 'mode = "light"' > "$current/theme/colors.toml"
echo light > "$current/theme.name"
check_theme '' catppuccin-latte -c 'luafile ~/.config/nvim/tests/appearance.lua'
echo 'background = "dark"' > "$config"
check_theme '' onedark
check_theme light catppuccin-latte
