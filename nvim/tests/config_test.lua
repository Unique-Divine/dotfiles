-- Start the real config with the installed plugins and check what it does.
-- Run: just test-nvim-config
-- Needs the plugins from lazy-lock.json and ts_ls.
local failures = 0
local function check(name, ok, got)
  if not ok then
    failures = failures + 1
    io.stderr:write(('FAIL %s (got %s)\n'):format(name, vim.inspect(got)))
  end
end

---@param keys string
---@return string? action description, or the mapped keys when it has none
local function mapped(keys)
  local map = vim.fn.maparg(keys, 'n', false, true)
  return map.desc or map.rhs
end

local function load_plugin(name)
  require('lazy').load({ plugins = { name } })
end

local function run()
  local dir = vim.fn.tempname()
  vim.fn.mkdir(dir, 'p')
  vim.fn.writefile({ '{}' }, dir .. '/package.json')
  vim.fn.writefile({ 'const x = 1;' }, dir .. '/a.ts')
  vim.fn.writefile({ '[package]', 'name = "t"', '[dependencies]' }, dir .. '/Cargo.toml')

  -- ts_ls is alone here: outside Git no other server attaches to hide a miss.
  vim.cmd.edit(dir .. '/a.ts')
  local attached = vim.wait(15000, function()
    return #vim.lsp.get_clients({ bufnr = 0, name = 'ts_ls' }) > 0 and mapped('gd') ~= nil
  end, 50)
  local names = vim.tbl_map(function(client)
    return client.name
  end, vim.lsp.get_clients({ bufnr = 0 }))
  check('ts_ls is the only server', vim.deep_equal(names, { 'ts_ls' }), names)
  check('ts_ls buffer maps gd', attached, mapped('gd'))
  check('ts_ls buffer maps rename', mapped('<leader>rn') ~= nil, mapped('<leader>rn'))

  for filetype, formatters in pairs(require('formatter.config').values.filetype) do
    check(filetype .. ' has a formatter', filetype == '*' or #formatters > 0, #formatters)
  end

  load_plugin('nvim-cmp')
  require('luasnip.loaders').load_lazy_loaded(vim.api.nvim_get_current_buf())
  local snippets = #(require('luasnip').get_snippets('typescript') or {})
  check('TypeScript snippets load', snippets > 0, snippets)

  vim.cmd.edit(dir .. '/Cargo.toml')
  local sources = vim.tbl_map(function(source)
    return source.name
  end, vim.tbl_values(require('cmp').core.sources))
  check('crates completes Cargo.toml', vim.tbl_contains(sources, 'crates'), sources)

  load_plugin('todo-comments.nvim')
  vim.wait(2000, function()
    return require('todo-comments.config').loaded
  end, 20)
  local todo = require('todo-comments.highlight').match('-- FIXME without a colon')
  check('FIXME without a colon is highlighted', todo ~= nil, todo)

  load_plugin('vim-tmux-navigator')
  for keys, command in pairs({
    ['<C-h>'] = 'Left',
    ['<C-j>'] = 'Down',
    ['<C-k>'] = 'Up',
    ['<C-l>'] = 'Right',
    ['<C-w>j'] = 'Down',
    ['<C-w>k'] = 'Up',
  }) do
    local action = mapped(keys) or ''
    check(keys .. ' moves ' .. command, action:find('TmuxNavigate' .. command) ~= nil, action)
  end
  check('<C-\\> opens the terminal', mapped('<C-\\>') == 'Toggle Terminal', mapped('<C-\\>'))

  load_plugin('nvim-dap')
  local recent = mapped('<leader>?')
  check('<leader>? opens recent files', (recent or ''):find('recently opened') ~= nil, recent)
end

local ok, err = xpcall(run, debug.traceback)
check('test ran to the end', ok, err)
if failures == 0 then
  io.stdout:write('Neovim config tests passed\n')
end
vim.cmd(failures == 0 and 'qall!' or 'cquit 1')
