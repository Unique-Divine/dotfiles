-- Window spacing and title bars. Omarchy loads this file after its own defaults, and
-- `just sync` links it to ~/.config/hypr/looknfeel.lua.
hl.config({
  general = {
    -- No space between windows and the screen edges or bar.
    gaps_out = 0,
    -- Each window adds this on its own side, so 2 leaves 4 px between two.
    gaps_in = 2,
  },
})

-- Hide the title bar while Ghostty is maximized.
hl.window_rule({
  match = { class = "^com[.]mitchellh[.]ghostty$", fullscreen_state_internal = 1 },
  ["hyprbars:no_bar"] = true,
})
