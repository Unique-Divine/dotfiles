-- Run with the installed plugins and language servers. See just test-fastmd.
local api = vim.api
local repo = vim.fn.tempname()
local wanted = vim.env.FASTMD_LSP == '1' and vim.fn.executable('fastmd-lsp') == 1
local function wait_for(description, predicate)
  assert(vim.wait(10000, predicate, 10), 'Timed out waiting for ' .. description)
end

local function attached(name, root)
  wait_for(name .. ' on ' .. api.nvim_buf_get_name(0), function()
    return #vim.lsp.get_clients({ bufnr = 0, name = name }) == 1
      and vim.fn.maparg('gd', 'n', false, true).buffer == 1
  end)
  local clients = vim.tbl_filter(function(c)
    return c.name == 'marksman' or c.name == 'fastmd_lsp'
  end, vim.lsp.get_clients({ bufnr = 0, _uninitialized = true }))
  assert(
    #clients == 1 and clients[1].root_dir == root,
    vim.inspect(vim.tbl_map(function(c)
      return { c.name, c.root_dir }
    end, clients))
  )
end

local function run()
  vim.fn.mkdir(repo, 'p')
  assert(vim.system({ 'git', 'init', '-q', repo }):wait().code == 0)
  local function write(name, lines)
    assert(vim.fn.writefile(lines, repo .. '/' .. name) == 0)
  end
  local function edit(name)
    vim.cmd.edit(vim.fn.fnameescape(repo .. '/' .. name))
  end
  write('index.md', { '[reader](/reader.md)', '[extra](reader.md)' })
  write('reader.md', { '---', 'title: Example', '---', '# Reader', '## Second heading' })
  write('other.md', { '## External' })
  write('more.mdx', { '# MDX' })
  edit('index.md')
  attached(wanted and 'fastmd_lsp' or 'marksman', repo)
  if not wanted then return end
  local function follow(name, line)
    api.nvim_win_set_cursor(0, { 1, 2 })
    vim.cmd('normal gd')
    wait_for('gd to ' .. name, function()
      return vim.fn.expand('%:t') == name and vim.fn.line('.') == line
    end)
    attached('fastmd_lsp', repo)
  end
  follow('reader.md', 4)
  vim.cmd('normal gr')
  wait_for('Telescope references', function()
    if vim.bo.filetype ~= 'TelescopePrompt' then return false end
    local picker = require('telescope.actions.state').get_current_picker(api.nvim_get_current_buf())
    return picker and picker.manager and picker.manager:num_results() == 2
  end)
  local prompt = api.nvim_get_current_buf()
  local rows = {}
  for item in require('telescope.actions.state').get_current_picker(prompt).manager:iter() do
    assert(item.filename == repo .. '/index.md')
    rows[item.lnum] = true
  end
  assert(rows[1] and rows[2])
  require('telescope.actions').close(prompt)
  api.nvim_feedkeys('', 'x', false) -- Drain the prompt's pending insert keys.
  vim.cmd('normal! ' .. vim.keycode('<C-o>'))
  assert(vim.fn.expand('%:t') == 'index.md')
  write('other.md', { 'first', '', '## External' })
  vim.fn.setline(1, '[updated](other.md#external)')
  follow('other.md', 3)
  edit('more.mdx')
  vim.bo.filetype = 'markdown.mdx'
  attached('marksman', repo)
  local linked = repo .. '/nested'
  local function git(...)
    local result = vim.system({ 'git', '-C', repo, ... }):wait()
    assert(result.code == 0, result.stderr)
  end
  git('add', 'index.md', 'reader.md')
  git(
    '-c',
    'user.name=Trial',
    '-c',
    'user.email=trial@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'Test links'
  )
  git('worktree', 'add', '-q', '--detach', linked)
  edit('nested/index.md')
  attached('fastmd_lsp', linked)
end

local function finish(ok, err)
  vim.fn.delete(repo, 'rf')
  if ok then
    print('Markdown LSP test passed ' .. (wanted and 'fastmd_lsp' or 'marksman'))
  else
    io.stderr:write(err .. '\n')
  end
  vim.cmd(ok and 'qall!' or 'cquit 1')
end

-- Yield to the input loop so InsertEnter loads cmp, then confirm an actual
-- nvim_lsp suggestion and verify its edit, including the replacement range.
local function complete(prefix, expected, done)
  vim.fn.setline(1, '[reader](' .. prefix .. ')')
  api.nvim_win_set_cursor(0, { 1, #('[reader](' .. prefix) })
  vim.cmd.startinsert()
  vim.defer_fn(function()
    local ok, err = xpcall(function()
      assert(vim.fn.mode() == 'i', vim.fn.mode() .. ' ' .. expected)
      local cmp = require('cmp')
      cmp.complete()
      wait_for('cmp ' .. expected, function()
        local first = cmp.get_entries()[1]
        return first
          and first.source.name == 'nvim_lsp'
          and first.completion_item.textEdit
          and first.completion_item.textEdit.newText == (expected:match('#(.+)') or expected)
      end)
      assert(cmp.confirm({ select = true, behavior = cmp.ConfirmBehavior.Replace }, function()
        vim.cmd.stopinsert()
        local line = vim.fn.getline(1)
        if line ~= '[reader](' .. expected .. ')' then
          finish(false, 'Unexpected completion: ' .. line)
          return
        end
        vim.defer_fn(done, 50)
      end))
    end, debug.traceback)
    if not ok then finish(false, err) end
  end, 50)
end

local ok, err = xpcall(run, debug.traceback)
if ok and wanted then
  vim.defer_fn(function()
    finish(false, 'Timed out waiting for completion')
  end, 25000)
  vim.defer_fn(function()
    complete('/rea', '/reader.md', function()
      complete('reader.md#sec', 'reader.md#second-heading', function()
        finish(true)
      end)
    end)
  end, 100)
else
  finish(ok, err)
end
