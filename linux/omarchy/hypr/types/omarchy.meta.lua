---@meta
-- Types for the Omarchy helpers these files use. Omarchy defines them in
-- /usr/share/omarchy/default/hypr/helpers.lua. Hyprland never loads this file.

-- What a shortcut runs when it is not a plain command or a dispatcher.
---@class omarchy.Action
---@field omarchy? string Runs omarchy-launch-<name>.
---@field menu? string Opens this Omarchy menu.
---@field panel? string Toggles this shell panel.
---@field panel_at? string Toggles a panel by bar position, as "section:index".
---@field audio? string
---@field brightness? string
---@field ipc? string Calls the shell, as "target.method".
---@field launch? string Runs this command as an app.
---@field webapp? string Opens this URL as an app.
---@field tui? string Runs this command in a terminal.
---@field focus? string|boolean Focuses a running copy instead of starting another.

---@class omarchy.Helpers
---@field universal_image_paste? fun() Set by clipboard.lua.
o = {}

-- Add a shortcut. An existing one on the same keys still runs.
---@param keys string For example "SUPER + SHIFT + V".
---@param description string? Shown in the keybindings menu.
---@param dispatcher string|omarchy.Action|HL.Dispatcher|function
---@param options? HL.BindOptions
function o.bind(keys, description, dispatcher, options) end

-- Replace whatever the keys did before.
---@param keys string
---@param description string?
---@param dispatcher string|omarchy.Action|HL.Dispatcher|function
---@param options? HL.BindOptions
function o.rebind(keys, description, dispatcher, options) end

-- Run a command as an app once, when Hyprland starts.
---@param command string
function o.launch_on_start(command) end
