local function preference()
  local override = vim.env.NVIM_BG
  if override == 'light' or override == 'dark' then
    return override
  end

  local config = vim.fn.stdpath('config')
  if vim.fn.executable('bun') == 1 then
    local result = vim.system({
      'bun', '--no-env-file', '-e',
      [[console.log(Bun.TOML.parse(await Bun.file("appearance.toml").text()).background)]],
    }, { cwd = config, text = true }):wait(1000)
    local mode = vim.trim(result.stdout or '')
    if result.code == 0 and (mode == 'auto' or mode == 'light' or mode == 'dark') then
      return mode
    end
    vim.notify('Invalid or missing appearance.toml, using auto', vim.log.levels.WARN)
  end
  return 'auto'
end

local function desktop()
  local result = vim.system({ 'omarchy-theme-color', 'mode' }):wait(1000)
  if result.code == 0 then
    return vim.trim(result.stdout)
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
  local mode = preference()
  if mode ~= 'auto' then
    return apply(mode)
  end
  if vim.fn.executable('omarchy-theme-color') == 0 then
    return apply('dark')
  end

  -- Omarchy replaces the theme directory before writing theme.name.
  local path = vim.fn.expand('~/.local/state/omarchy/current/theme.name')
  local watcher = assert(vim.uv.new_fs_poll())
  watcher:start(path, 1000, vim.schedule_wrap(function(err)
    if not err then
      apply(desktop())
    end
  end))
  apply(desktop() or 'dark')
end

return { setup = setup }
