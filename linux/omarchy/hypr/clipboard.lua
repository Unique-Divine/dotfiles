-- Image paste needs the raw Ctrl+V shortcut in terminal agents.
o.universal_image_paste = function()
  hl.dispatch(hl.dsp.send_key_state({ mods = "CTRL", key = "V", state = "down" }))
  hl.timer(function()
    hl.dispatch(hl.dsp.send_key_state({ mods = "CTRL", key = "V", state = "up" }))
  end, { timeout = 50, type = "oneshot" })
end

-- Query Wayland outside the compositor callback to avoid blocking clipboard IPC.
o.rebind(
  "SUPER + V",
  "Universal paste",
  [[
  if timeout 1 wl-paste --list-types | grep -q '^image/'; then
    hyprctl dispatch 'o.universal_image_paste'
  else
    hyprctl dispatch 'o.universal_paste'
  fi
]]
)

o.bind("SUPER + SHIFT + V", "Paste last Superwhisper dictation", "paste-dictation")
