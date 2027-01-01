-- Run: nvim --headless -u NONE -l nvim/tests/lsp_tooling_test.lua
local source = debug.getinfo(1, 'S').source:sub(2)
local nvim_dir = vim.fn.fnamemodify(source, ':p:h:h')
package.path = nvim_dir .. '/lua/?.lua;' .. package.path

local lsp_restart = require('core.lsp-restart')
local installers = require('core.mason-installers')
local bun_lsp = require('core.bun-lsp')

local failures = 0
local function check(name, ok)
  if not ok then
    failures = failures + 1
    io.stderr:write('FAIL ' .. name .. '\n')
  end
end

-- should_restart: crash restarts, clean exit and repeat crash do not.
local window = 60000
check('clean exit', not lsp_restart.should_restart(nil, 0, 0, 1000, window))
check('first crash', lsp_restart.should_restart(nil, 134, 0, 1000, window))
check('signal', lsp_restart.should_restart(nil, 0, 6, 1000, window))
check('repeat crash', not lsp_restart.should_restart(1000, 1, 0, 30000, window))
check('later crash', lsp_restart.should_restart(1000, 1, 0, 61000, window))

-- needed_installers groups packages by installer and skips release assets.
check('purl type', installers.purl_type('pkg:npm/prettier@3.9.6') == 'npm')
check('purl scoped', installers.purl_type('pkg:npm/%40vue/x@1') == 'npm')
check(
  'needed',
  vim.deep_equal(
    installers.needed_installers({
      prettier = 'pkg:npm/prettier@3.9.6',
      gopls = 'pkg:golang/golang.org/x/tools/gopls@v0.23.0',
      bash = 'pkg:npm/bash-language-server@5.6.0',
      marksman = 'pkg:github/artempyanykh/marksman@2026-02-08',
    }),
    { npm = { 'bash', 'prettier' }, golang = { 'gopls' } }
  )
)

-- bun-lsp resolves Bun's global node_modules and prefers project TypeScript.
check('bun default', bun_lsp.node_modules({ HOME = '/h' }) == '/h/.bun/install/global/node_modules')
check(
  'bun install',
  bun_lsp.node_modules({ HOME = '/h', BUN_INSTALL = '/b' }) == '/b/install/global/node_modules'
)
check('bun global dir', bun_lsp.node_modules({
  HOME = '/h',
  BUN_INSTALL_GLOBAL_DIR = '/g',
}) == '/g/node_modules')
check(
  'tsdk project',
  bun_lsp.tsdk('/p/node_modules/typescript/lib', '/g') == '/p/node_modules/typescript/lib'
)
check('tsdk global', bun_lsp.tsdk('', '/g') == '/g/typescript/lib')

-- A complete receipt set and working installers cannot prove PATH discovery.
local home = vim.fn.tempname() .. ' mason home'
local mason = home .. '/.local/share/mason-fixture/mason'
local mason_bin = mason .. '/bin'
local local_bin = home .. '/.local/bin'
vim.fn.mkdir(mason_bin, 'p')
vim.fn.mkdir(local_bin, 'p')
local lock_path = vim.fs.joinpath(nvim_dir, 'mason.lock')
local entries = assert(require('core.mason-lock').read_lock(lock_path))
for _, entry in ipairs(entries) do
  local pkg = mason .. '/packages/' .. entry.name
  vim.fn.mkdir(pkg, 'p')
  local names = ({ delve = { 'dlv' }, protolint = { 'protolint', 'protoc-gen-protolint' } })[entry.name]
    or { entry.name }
  local links = {}
  for _, name in ipairs(names) do
    links[name] = name
    vim.fn.writefile({ '#!/bin/sh', 'exit 0' }, mason_bin .. '/' .. name)
    vim.uv.fs_chmod(mason_bin .. '/' .. name, 493)
  end
  vim.fn.writefile({
    vim.json.encode({
      source = { id = ('pkg:github/test/%s@%s'):format(entry.name, entry.version) },
      links = { bin = links },
    }),
  }, pkg .. '/mason-receipt.json')
end
local function run_mason_health(shell, inherited_path)
  local argv = {
    vim.v.progpath,
    '--headless',
    '-u',
    'NONE',
    '-i',
    'NONE',
    '-l',
    nvim_dir .. '/mason-health.lua',
  }
  if shell then
    vim.list_extend(shell, argv)
    argv = shell
  end
  return vim
    .system(argv, {
      clear_env = true,
      text = true,
      env = {
        HOME = home,
        -- A warm caller already sees Mason. The login probe starts with a clean PATH.
        PATH = inherited_path or (mason_bin .. ':/usr/sbin:/usr/bin:/sbin:/bin'),
        TERM = 'dumb',
        ZDOTDIR = home,
        NVIM_APPNAME = 'mason-fixture',
      },
    })
    :wait(20000)
end
local missing_path = run_mason_health()
check(
  'receipts pass before executable discovery',
  (missing_path.stdout .. missing_path.stderr):find(
    ('Mason lock check passed for %d package(s)'):format(#entries),
    1,
    true
  )
)
check(
  'Mason binaries missing from fresh login fail health',
  missing_path.code == 1 and missing_path.stderr:find('fresh Zsh login cannot find dlv', 1, true)
)

local zsh_dir = home .. '/boku/dotfiles/linux/zsh'
vim.fn.mkdir(zsh_dir, 'p')
for _, name in ipairs({ 'aliases.sh', 'quick.sh' }) do
  assert(vim.uv.fs_copyfile(nvim_dir .. '/../linux/zsh/' .. name, zsh_dir .. '/' .. name))
end
local bash_dir = home .. '/boku/dotfiles/linux/bash'
vim.fn.mkdir(bash_dir, 'p')
for _, name in ipairs({ 'shell-env.sh', 'bashlib.sh' }) do
  assert(vim.uv.fs_copyfile(nvim_dir .. '/../linux/bash/' .. name, bash_dir .. '/' .. name))
end
assert(vim.uv.fs_copyfile(nvim_dir .. '/../linux/zsh/zshenv', home .. '/.zshenv'))
-- Homebrew, mise and local commands may appear earlier on PATH.
vim.fn.writefile({ '#!/bin/sh', 'exit 0' }, local_bin .. '/buf')
vim.uv.fs_chmod(local_bin .. '/buf', 493)
local managed_path = run_mason_health()
if managed_path.code ~= 0 then
  io.stderr:write(managed_path.stdout, managed_path.stderr)
end
check('managed fresh login discovers Mason while allowing earlier tools', managed_path.code == 0)

vim.fn.writefile({
  'cd -- "$HOME"',
  'path=("$HOME/.local/bin" /usr/bin /bin .local/share/mason-fixture/mason/bin)',
}, home .. '/.zprofile')
check('relative PATH entries use the fresh login working directory', run_mason_health().code == 0)

local function run_interactive_health()
  return run_mason_health({
    'zsh',
    '-lic',
    'whence -p buf; exec "$@"',
    'mason-health',
  }, '/usr/bin:/bin')
end

local interactive = run_interactive_health()
check(
  'interactive login health allows a tool earlier on PATH',
  interactive.code == 0 and interactive.stdout:find(local_bin .. '/buf', 1, true)
)

vim.fn.writefile({
  'if [[ -o interactive ]]; then path=("$HOME/.local/bin" /usr/bin /bin); fi',
}, home .. '/.zlogin')
local reset = run_interactive_health()
check(
  'interactive-only PATH reset fails inherited Neovim lookup',
  reset.code == 1
    and reset.stderr:find('headless Neovim cannot find dlv', 1, true)
    and not reset.stderr:find('fresh Zsh login cannot find', 1, true)
)
check(
  'Bash without Mason on PATH can still check a managed fresh Zsh login',
  run_mason_health({ 'bash', '-c', 'exec "$@"', 'mason-health' }, '/usr/bin:/bin').code == 0
)

vim.fn.delete(mason_bin .. '/protoc-gen-protolint')
local missing_link = run_mason_health()
check(
  'health requires each executable in a multi-bin receipt',
  missing_link.code == 1 and missing_link.stderr:find('cannot find protoc-gen-protolint', 1, true)
)
vim.fn.delete(home, 'rf')

if failures > 0 then
  vim.cmd('cquit 1')
end
print('lsp tooling tests passed')
vim.cmd('cquit 0')
