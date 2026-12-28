local M = {}

local function first_line(cmd)
  local result = vim.system(cmd, { text = true, timeout = 10000 }):wait()
  return result.code == 0 and vim.split(result.stdout, '\n')[1] or nil
end

function M.check()
  local health = vim.health
  health.start('tuicr.nvim')

  if vim.fn.has('nvim-0.11') == 1 then
    health.ok('Neovim 0.11 or later')
  else
    health.error('Neovim 0.11 or later is required')
  end

  for _, name in ipairs({ 'tuicr', 'git' }) do
    local version = vim.fn.executable(name) == 1 and first_line({ name, '--version' })
    if version then
      health.ok(version)
    else
      health.error(('the %s command is missing or does not run'):format(name))
    end
  end

  if vim.fn.executable('gh') ~= 1 then
    health.warn('the gh command is missing; `:Tuicr pr` cannot list pull requests')
  elseif first_line({ 'gh', 'auth', 'status' }) then
    health.ok('gh is signed in')
  else
    health.warn('gh cannot confirm its sign-in; `:Tuicr pr` may fail', 'Run `gh auth status`')
  end

  if pcall(require, 'oil') then
    health.ok('oil.nvim found')
  else
    health.info('oil.nvim not found; `:Tuicr` cannot review the folder on screen')
  end
end

return M
