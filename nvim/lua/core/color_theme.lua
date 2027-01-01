local function desktop()
  local result = vim.system({ 'omarchy-theme-color', 'mode' }):wait(1000)
  if result.code == 0 then
    local mode = vim.trim(result.stdout)
    if mode == 'light' or mode == 'dark' then
      return mode
    end
  end
end

local function apply(mode)
  if mode == 'light' then
    vim.cmd.colorscheme('catppuccin-latte')
  elseif mode == 'dark' then
    vim.o.background = 'dark'
    require('onedark').set_options('style', 'deep')
    vim.cmd.colorscheme('onedark')
  end
end

local function setup()
  if vim.fn.executable('omarchy-theme-color') == 0 then
    return apply('dark')
  end

  -- Omarchy replaces the theme directory before writing theme.name.
  local path = vim.fn.expand('~/.local/state/omarchy/current/theme.name')
  local watcher = assert(vim.uv.new_fs_poll())
  watcher:start(
    path,
    1000,
    vim.schedule_wrap(function(err)
      if not err then
        apply(desktop())
      end
    end)
  )
  apply(desktop() or 'dark')
end

return { setup = setup }
