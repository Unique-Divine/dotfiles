local keyboard = require("default.hypr.keyboard")
local slash = keyboard.key("SLASH")
local keybindings = { menu = "learn.keybindings" }

o.rebind("SUPER + " .. slash, "Keybindings", keybindings)
o.rebind("SUPER + SHIFT + " .. slash, "Keybindings", keybindings)

o.bind("SUPER + H", "Focus on left window", hl.dsp.focus({ direction = "l" }))
o.rebind("SUPER + J", "Focus on below window", hl.dsp.focus({ direction = "d" }))
o.rebind("SUPER + K", "Focus on above window", hl.dsp.focus({ direction = "u" }))
o.rebind("SUPER + L", "Focus on right window", hl.dsp.focus({ direction = "r" }))
