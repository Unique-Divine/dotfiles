-- Save real files in the real config and check what reaches the disk.
-- Run: just test-nvim-config
-- Needs the plugins from lazy-lock.json, prettier, stylua and gopls.
vim.env.XDG_CONFIG_HOME = nil -- already read; gopls would write its files there
local root = vim.fn.tempname()
local failures = 0

---@param path string
---@param lines string[]
---@return string
local function write(path, lines)
  path = root .. '/' .. path
  vim.fn.mkdir(vim.fs.dirname(path), 'p')
  vim.fn.writefile(lines, path)
  return path
end

---@param name string
---@param path string
---@param want string[]
local function check(name, path, want)
  local got = vim.fn.readfile(path)
  if not vim.deep_equal(got, want) then
    failures = failures + 1
    io.stderr:write(('FAIL %s (got %s)\n'):format(name, vim.inspect(got)))
  end
end

---@param path string
---@param server? string wait for this language server first
local function save(path, server)
  vim.cmd.edit(path)
  if server then
    vim.wait(15000, function()
      return #vim.lsp.get_clients({ bufnr = 0, name = server }) > 0
    end, 50)
  end
  vim.cmd('silent write')
end

local function run()
  local js = { 'const   x = {a:"b"};' }
  local lua = { "local x = 'a'" }
  for _, repo in ipairs({ 'styled', 'plain' }) do
    vim.fn.mkdir(root .. '/' .. repo .. '/.git', 'p')
  end
  write('styled/.prettierrc', { '{ "singleQuote": true }' })
  write('styled/stylua.toml', { 'quote_style = "AutoPreferDouble"' })
  write('packaged/package.json', { '{ "prettier": { "tabWidth": 8 } }' })

  local path = write('styled/src/a.js', js)
  save(path)
  check('a repo uses its own Prettier settings', path, { "const x = { a: 'b' };" })

  path = write('packaged/a.js', { 'if (x) {', 'y()', '}' })
  save(path)
  check('Prettier settings in package.json count', path, {
    'if (x) {',
    '        y();',
    '}',
  })

  path = write('plain/a.ts', js)
  save(path, 'ts_ls')
  check('a repo without Prettier settings is left alone', path, js)

  path = write('loose/a.js', js)
  save(path)
  check('a file outside any repo uses the personal defaults', path, { 'const x = { a: "b" }' })

  path = write('styled/a.lua', lua)
  save(path)
  check('a repo uses its own StyLua settings', path, { 'local x = "a"' })

  path = write('plain/a.lua', { 'local   x = 1' })
  save(path, 'lua_ls')
  check('a repo without StyLua settings is left alone', path, { 'local   x = 1' })

  path = write('loose/a.lua', { 'if x then', 'y("a")', 'end' })
  save(path)
  check('a Lua file outside any repo uses the personal defaults', path, {
    'if x then',
    "  y('a')",
    'end',
  })

  write('styled/linked.lua', lua)
  vim.uv.fs_symlink(root .. '/styled/linked.lua', root .. '/loose/linked.lua')
  path = root .. '/loose/linked.lua'
  save(path)
  check('a link follows the repo it points into', path, { 'local x = "a"' })
  assert(vim.uv.fs_lstat(path).type == 'link', 'saving replaced the link with a file')

  -- Opening the second project must not stop formatting in the first.
  local go = { 'package main', 'func main(){', '}' }
  local formatted = { 'package main', '', 'func main() {', '}' }
  local projects = {}
  for _, name in ipairs({ 'go1', 'go2' }) do
    write(name .. '/go.mod', { 'module ' .. name, '', 'go 1.22' })
    projects[name] = write(name .. '/main.go', go)
    vim.cmd.edit(projects[name])
    vim.wait(15000, function()
      return #vim.lsp.get_clients({ bufnr = 0, name = 'gopls' }) > 0
    end, 50)
  end
  for name, file in pairs(projects) do
    save(file, 'gopls')
    check(name .. ' formats with two Go projects open', file, formatted)
  end

  vim.cmd('silent FormatToggle')
  path = write('loose/off.js', js)
  save(path)
  check('FormatToggle stops Prettier', path, js)
  path = write('go1/off.go', go)
  save(path, 'gopls')
  check('FormatToggle stops language servers', path, go)
  vim.cmd('silent Format')
  vim.cmd('silent write')
  check('Format works while format on save is off', path, formatted)
  vim.cmd('silent FormatToggle')
  path = write('loose/on.js', js)
  save(path)
  check('FormatToggle turns formatting back on', path, { 'const x = { a: "b" }' })
end

local ok, err = xpcall(run, debug.traceback)
if not ok then
  failures = failures + 1
  io.stderr:write('FAIL test stopped early: ' .. err .. '\n')
end
vim.fn.delete(root, 'rf')
if failures == 0 then
  io.stdout:write('Neovim format tests passed\n')
end
vim.cmd(failures == 0 and 'qall!' or 'cquit 1')
