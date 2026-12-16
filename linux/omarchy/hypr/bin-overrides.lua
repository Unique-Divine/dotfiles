-- Put ~/boku/dotfiles/linux/omarchy/bin ahead of Omarchy's bin on the PATH
-- that Hyprland gives keybindings and launched apps. Omarchy's envs.lua puts
-- $OMARCHY_PATH/bin first, so a same-named script elsewhere never runs.
-- This directory holds only deliberate overrides, such as omarchy-agent.
local home = os.getenv("HOME")
local overrides = home .. "/boku/dotfiles/linux/omarchy/bin"
local omarchy_bin = (os.getenv("OMARCHY_PATH") or "/usr/share/omarchy") .. "/bin"

local kept = { overrides, omarchy_bin }
for entry in (os.getenv("PATH") or "/usr/local/bin:/usr/bin"):gmatch("[^:]+") do
  if entry ~= overrides and entry ~= omarchy_bin then
    table.insert(kept, entry)
  end
end
hl.env("PATH", table.concat(kept, ":"))
