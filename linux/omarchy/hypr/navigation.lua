local keyboard = require("default.hypr.keyboard")
local slash = keyboard.key("SLASH")
local keybindings = { menu = "learn.keybindings" }

o.rebind("SUPER + " .. slash, "Keybindings", keybindings)
o.rebind("SUPER + SHIFT + " .. slash, "Keybindings", keybindings)

o.bind("SUPER + H", "Focus on left window", hl.dsp.focus({ direction = "l" }))
o.rebind("SUPER + J", "Focus on below window", hl.dsp.focus({ direction = "d" }))
o.rebind("SUPER + K", "Focus on above window", hl.dsp.focus({ direction = "u" }))
o.rebind("SUPER + L", "Focus on right window", hl.dsp.focus({ direction = "r" }))

o.bind("SUPER + SHIFT + H", "Swap window to the left", hl.dsp.window.swap({ direction = "l" }))
o.bind("SUPER + SHIFT + J", "Swap window down", hl.dsp.window.swap({ direction = "d" }))
o.bind("SUPER + SHIFT + K", "Swap window up", hl.dsp.window.swap({ direction = "u" }))
o.bind("SUPER + SHIFT + L", "Swap window to the right", hl.dsp.window.swap({ direction = "r" }))

o.rebind("SUPER + F", "Full width", hl.dsp.window.fullscreen({ mode = "maximized" }))
o.rebind("SUPER + CTRL + F", "Toggle full screen desktop", "omarchy-toggle-fullscreen-desktop")
o.rebind("SUPER + CTRL + ALT + F", "Full screen", hl.dsp.window.fullscreen({ mode = "fullscreen" }))
o.rebind("SUPER + ALT + F", "Tiled full screen", "omarchy-hyprland-window-tiled-fullscreen-toggle")

-- Bind Alt+Tab only while the Alt Tab Plus UD panel is enabled.
local omarchy = os.getenv("HOME") .. "/.config/omarchy/"
local id = "io.github.unique-divine.alt-tab-plus"
local config = io.open(omarchy .. "shell.json", "r")
if config then
  local settings = config:read("*a")
  config:close()
  if settings:find('"' .. id .. '"', 1, true) then
    local path = omarchy .. "plugins/" .. id .. "/bindings.lua"
    local file = io.open(path, "r")
    if file then
      file:close()
      dofile(path)
    end
  end
end
