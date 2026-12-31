hl.unbind("PRINT")

local hold_ms = 250
local pending

local function press()
  pending = hl.timer(function()
    pending = nil
    hl.exec_cmd("omarchy screenshot")
  end, { timeout = hold_ms, type = "oneshot" })
end

local function release()
  -- The picker already opened if the timer fired.
  if not pending then return end
  pending:set_enabled(false)
  pending = nil
  hl.exec_cmd("ud-screenshot-window")
end

o.bind_hold("CTRL + HOME", "Screenshot (hold for picker)", press,
  "Screenshot (tap for focused window)", release)
