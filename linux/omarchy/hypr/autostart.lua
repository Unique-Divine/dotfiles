-- Startup programs and the environment of apps Hyprland launches. `just sync`
-- links this file to ~/.config/hypr/autostart.lua.
local home = os.getenv("HOME")
local dir = home .. "/boku/dotfiles/linux/omarchy/hypr/"

dofile(dir .. "herdr-autostart.lua")
dofile(dir .. "bin-overrides.lua")

-- Screenshots and recordings go to the lowercase home folders.
hl.env("OMARCHY_SCREENSHOT_DIR", home .. "/pictures/screenshots")
hl.env("OMARCHY_SCREENRECORD_DIR", home .. "/audiovideo")
