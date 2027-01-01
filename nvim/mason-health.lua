-- Read-only Mason lock, installer, and executable checks for `just health`.
local source = debug.getinfo(1, 'S').source:sub(2)
local nvim_dir = vim.fn.fnamemodify(source, ':p:h')
package.path = nvim_dir .. '/lua/?.lua;' .. package.path

local mason_root = vim.env.MASON_ROOT
  or vim.env.MASON
  or (vim.fn.stdpath('data') .. '/mason')

local mason_lock = require('core.mason-lock')
local ok, executables = mason_lock.check {
  lock_path = vim.env.MASON_LOCK_PATH or (nvim_dir .. '/mason.lock'),
  mason_root = mason_root,
  collect_executables = true,
}

for _, problem in ipairs(require('core.mason-installers').problems(mason_root)) do
  vim.api.nvim_echo({ { 'mason: ' .. problem .. '\n' } }, true, { err = true })
  ok = false
end

if executables and #executables > 0 then
  for _, problem in ipairs(require('core.mason-path').problems(
    mason_root .. '/bin', executables
  )) do
    vim.api.nvim_echo({ { 'mason: ' .. problem .. '\n' } }, true, { err = true })
    ok = false
  end
end

vim.cmd('cquit ' .. (ok and '0' or '1'))
