-- Run: nvim --headless -u NONE -l nvim/tuicr.nvim/tests/tuicr_test.lua
local source = debug.getinfo(1, 'S').source:sub(2)
local plugin = vim.fn.fnamemodify(source, ':p:h:h')
package.path = plugin .. '/lua/?.lua;' .. plugin .. '/lua/?/init.lua;' .. package.path

local tuicr = require('tuicr')
local pick = require('tuicr.pick')

local failures = 0
local function check(name, got, want)
  if not vim.deep_equal(got, want) then
    failures = failures + 1
    io.stderr:write(
      ('FAIL %s\n  got  %s\n  want %s\n'):format(name, vim.inspect(got), vim.inspect(want))
    )
  end
end

local tmp = vim.uv.fs_realpath(vim.fn.tempname():match('^(.*)/')) .. '/tuicr test'
vim.fn.mkdir(tmp, 'p')
local function git(cwd, ...)
  local result = vim
    .system({
      'git',
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'protocol.file.allow=always',
      ...,
    }, { cwd = cwd, text = true })
    :wait()
  assert(result.code == 0, result.stderr)
  return vim.trim(result.stdout)
end
local function write(path, text)
  vim.fn.writefile({ text }, path)
end
local function repo(name)
  local path = tmp .. '/' .. name
  vim.fn.mkdir(path, 'p')
  git(path, 'init', '-q', '-b', 'main')
  write(path .. '/a.md', 'base')
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'base')
  return path
end

-- A submodule inside a parent repo, like dotfiles inside boku.
local parent = repo('parent')
git(parent, 'submodule', 'add', '-q', repo('child'), 'sub')
local sub = parent .. '/sub'
vim.fn.mkdir(sub .. '/my docs', 'p')
write(sub .. '/my docs/b c.md', 'text')

local in_file = { file = sub .. '/a.md', cwd = parent }
local in_oil = { folder = sub .. '/my docs/', cwd = parent }
local nowhere = { cwd = parent }
local function parse(args, ctx)
  local action, err = tuicr.parse(args, ctx)
  return action or err
end
local function file_action(path, ...)
  return { kind = 'run', args = { '--file', path, ... }, cwd = sub, save = true }
end

check('no args in file', parse({}, in_file), file_action(in_file.file))
check('no args in oil', parse({}, in_oil), file_action(in_oil.folder))
check(
  'no args elsewhere',
  parse({}, nowhere),
  'nothing to review here; open a file or an Oil folder'
)
check('percent in file', parse({ '%' }, in_file), file_action(in_file.file))
check('percent in oil', parse({ '%' }, in_oil), file_action(in_oil.folder))
check(
  'path with spaces',
  parse({ 'sub/my docs/b c.md' }, nowhere),
  file_action(sub .. '/my docs/b c.md')
)
check('folder path', parse({ sub .. '/my docs' }, nowhere), file_action(sub .. '/my docs'))
check(
  'path then flag',
  parse({ 'sub/a.md', '--line', '3' }, nowhere),
  file_action(sub .. '/a.md', '--line', '3')
)
check(
  'mistyped path',
  parse({ 'sub/nope.md' }, nowhere),
  'no such file, folder or command: sub/nope.md'
)
check(
  'flags use owning repo',
  parse({ '-w' }, in_file),
  { kind = 'run', args = { '-w' }, cwd = sub, save = true }
)
check('range', parse({ '-r', 'main..HEAD' }, nowhere), {
  kind = 'run',
  args = { '-r', 'main..HEAD' },
  cwd = parent,
  save = true,
})
check('worktrees', parse({ 'wt' }, in_file), { kind = 'wt', cwd = sub })
check('worktrees extra', parse({ 'wt', 'x' }, in_file), 'wt takes no arguments')

check('pr list', parse({ 'pr' }, in_file), { kind = 'pr', cwd = sub })
for _, flags in ipairs({ { '--repo', 'o/r' }, { '-R', 'o/r' }, { '--repo=o/r' } }) do
  check(
    'pr list repo',
    parse({ 'pr', unpack(flags) }, nowhere),
    { kind = 'pr', repo = 'o/r', cwd = parent }
  )
end
local function pr_action(target)
  return { kind = 'run', args = { 'pr', target }, cwd = parent }
end
check('pr number', parse({ 'pr', '12' }, nowhere), pr_action('12'))
check('pr slug', parse({ 'pr', 'o/r#12' }, nowhere), pr_action('o/r#12'))
check(
  'pr url',
  parse({ 'pr', 'https://github.com/o/r/pull/12' }, nowhere),
  pr_action('https://github.com/o/r/pull/12')
)
check('pr number then repo', parse({ 'pr', '12', '--repo', 'o/r' }, nowhere), pr_action('o/r#12'))
check('pr repo then number', parse({ 'pr', '--repo', 'o/r', '12' }, nowhere), pr_action('o/r#12'))
for _, args in ipairs({ { 'pr', '--repo' }, { 'pr', '--repo', 'r' }, { 'pr', '--repo', '--theme' } }) do
  check('pr bad repo', parse(args, nowhere), '--repo needs OWNER/REPO')
end
check(
  'pr url and repo',
  parse({ 'pr', 'o/r#1', '--repo', 'o/r' }, nowhere),
  'use --repo with a PR number, or alone to list PRs'
)

-- A pull request prints a line before tuicr starts, because tuicr draws nothing
-- until its gh calls finish. The stand-in tuicr below only echoes its arguments.
check('no loading line for a file', tuicr.loading_line({ '--file', 'a.md' }), '')
local bin = tmp .. '/bin'
vim.fn.mkdir(bin)
vim.fn.writefile({ '#!/bin/sh', 'echo "ran: $*"' }, bin .. '/tuicr')
vim.fn.setfperm(bin .. '/tuicr', 'rwxr-xr-x')
local old_path, old_shell = vim.env.PATH, vim.env.SHELL
vim.env.PATH = bin .. ':' .. old_path
vim.env.SHELL = 'cat'
vim.o.columns = 200 -- wide enough that the line does not wrap
local function terminal_text(args)
  tuicr.open(args, tmp)
  local buf = vim.api.nvim_get_current_buf()
  local text
  vim.wait(5000, function()
    text = table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), ' ')
    return text:find('ran: ', 1, true) ~= nil
  end)
  vim.api.nvim_buf_delete(buf, { force = true })
  return (text:gsub('%s+', ' '))
end
local pr_text = terminal_text({ 'pr', 'o/r#12' })
check(
  'loading line shown first',
  pr_text:match('^(tuicr pr o/r#12: loading from GitHub through gh)') ~= nil,
  true
)
check(
  'pr runs after loading line',
  pr_text:match('every call returns%. ran: pr o/r#12') ~= nil,
  true
)
check(
  'file opens with no loading line',
  vim.trim(terminal_text({ '--file', 'a.md' })),
  'ran: --file a.md'
)
vim.env.PATH, vim.env.SHELL = old_path, old_shell

check('complete words', vim.list_slice(tuicr.complete('p', 'Tuicr p'), 1, 1), { 'pr' })
check('complete repo', tuicr.complete('--', 'Tuicr pr --'), { '--repo' })
check(
  'complete path',
  tuicr.complete(sub .. '/my', 'Tuicr ' .. sub .. '/my'),
  { vim.fn.fnameescape(sub .. '/my docs/') }
)

local prs, pr_lines = pick.parse_prs(vim.json.encode({
  {
    number = 7,
    title = 'Fix\nit',
    author = { login = 'ana' },
    headRefName = 'fix',
    isDraft = true,
    url = 'u7',
  },
  {
    number = 12,
    title = 'Longer title',
    author = { login = 'bo' },
    headRefName = 'long',
    isDraft = false,
    url = 'u12',
  },
}))
check('pr urls', { prs[1].url, prs[2].url }, { 'u7', 'u12' })
check('pr lines', pr_lines, {
  '#7   Fix it        ana  fix  [draft]',
  '#12  Longer title  bo   long',
})
check('no prs', { pick.parse_prs('[]') }, { {}, {} })

-- Worktrees: real Git output, then what a pick would review.
local origin = repo('origin')
git(tmp, 'clone', '-q', origin, 'clone')
local clone = tmp .. '/clone'
local feature = tmp .. '/feature tree'
git(clone, 'worktree', 'add', '-q', '-b', 'feat', feature)
git(clone, 'worktree', 'add', '-q', '--detach', tmp .. '/gone')
vim.fn.delete(tmp .. '/gone', 'rf')
local worktrees = pick.parse_worktrees(git(clone, 'worktree', 'list', '--porcelain', '-z'))
check(
  'worktrees parsed',
  vim.tbl_map(function(item)
    return { item.path, item.branch }
  end, worktrees),
  { { clone, 'main' }, { feature, 'feat' } }
)

local base = git(clone, 'rev-parse', 'HEAD')
check(
  'worktree clean',
  { pick.worktree_args(feature) },
  { nil, 'nothing to review in ' .. feature }
)
write(feature .. '/new.md', 'new')
check('worktree uncommitted', pick.worktree_args(feature), { '-w' })
git(feature, 'add', '.')
git(feature, 'commit', '-qm', 'feat')
check('worktree commits', pick.worktree_args(feature), { '-r', base .. '..HEAD' })
write(feature .. '/a.md', 'dirty')
check('worktree both', pick.worktree_args(feature), { '-r', base .. '..HEAD', '-w' })

local sorted, lines = pick.add_commits({
  { path = '/x', head = 'aa', branch = 'old' },
  { path = '/y', head = 'bb', branch = 'newer' },
  { path = '/z', head = '00', branch = 'empty' },
}, 'aa\t100\t2026-01-01\tfirst\nbb\t200\t2026-01-02\tsecond\n')
check(
  'worktrees sorted',
  vim.tbl_map(function(item)
    return item.path
  end, sorted),
  { '/y', '/x', '/z' }
)
check('worktree line', lines[1], 'newer  /y  2026-01-02  second')

-- The tracked help tags match the help file.
local docs = tmp .. '/doc'
vim.fn.mkdir(docs)
vim.fn.writefile(vim.fn.readfile(plugin .. '/doc/tuicr.txt'), docs .. '/tuicr.txt')
vim.cmd.helptags(vim.fn.fnameescape(docs))
check('help tags current', vim.fn.readfile(plugin .. '/doc/tags'), vim.fn.readfile(docs .. '/tags'))

vim.fn.delete(tmp, 'rf')
if failures > 0 then
  io.stderr:write(failures .. ' failed\n')
  vim.cmd('cquit 1')
end
print('tuicr.nvim tests passed')
