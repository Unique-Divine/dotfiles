-- Window spacing. Omarchy loads this file after its own defaults, and
-- `just sync` links it to ~/.config/hypr/looknfeel.lua.
hl.config({
  general = {
    -- No space between windows and the screen edges or bar.
    gaps_out = 0,
    -- Each window adds this on its own side, so 2 leaves 4 px between two.
    gaps_in = 2,
  },
})
