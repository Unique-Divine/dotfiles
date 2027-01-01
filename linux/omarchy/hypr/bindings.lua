-- Omarchy loads this file after its own key bindings, and `just sync` links it
-- to ~/.config/hypr/bindings.lua. Each name is a file in this directory.
local dir = os.getenv("HOME") .. "/boku/dotfiles/linux/omarchy/hypr/"

for _, name in ipairs({ "screenshot", "navigation", "clipboard", "mana" }) do
  dofile(dir .. name .. ".lua")
end
