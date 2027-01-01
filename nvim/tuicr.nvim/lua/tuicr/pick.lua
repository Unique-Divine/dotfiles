local M = {}

local PR_LIMIT = 100
local HEADER_LINES = 2

--- Run a command in the background. Calls back with stdout, or nil and an error.
local function run(cmd, cwd, callback)
  local ok, err = pcall(
    vim.system,
    cmd,
    { cwd = cwd, text = true, timeout = 20000 },
    function(result)
      vim.schedule(function()
        if result.code == 0 then
          callback(result.stdout)
        elseif result.code == 124 then
          callback(nil, cmd[1] .. ' timed out')
        else
          local detail = vim.trim(result.stderr or '')
          callback(nil, detail ~= '' and detail or ('%s exited %d'):format(cmd[1], result.code))
        end
      end)
    end
  )
  if not ok then
    callback(nil, tostring(err))
  end
end

local function one_line(text)
  return (text:gsub('%s+', ' '))
end

--- Pad every column but the last to its widest cell.
local function align(rows)
  local widths = {}
  for _, cells in ipairs(rows) do
    for i, cell in ipairs(cells) do
      widths[i] = math.max(widths[i] or 0, vim.fn.strdisplaywidth(cell))
    end
  end
  return vim.tbl_map(function(cells)
    local padded = {}
    for i, cell in ipairs(cells) do
      local gap = i < #cells and widths[i] - vim.fn.strdisplaywidth(cell) or 0
      padded[i] = cell .. (' '):rep(gap)
    end
    return table.concat(padded, '  ')
  end, rows)
end

function M.parse_prs(json)
  local items = vim.json.decode(json)
  local lines = align(vim.tbl_map(function(pr)
    return {
      '#' .. pr.number,
      vim.fn.strcharpart(one_line(pr.title), 0, 70),
      pr.author.login,
      pr.headRefName .. (pr.isDraft and '  [draft]' or ''),
    }
  end, items))
  return items, lines
end

--- Parse `git worktree list --porcelain -z`, leaving out entries with no files.
function M.parse_worktrees(output)
  local items = {}
  local item = {}
  for _, field in ipairs(vim.split(output, '\0', { plain = true })) do
    local key, value = field:match('^(%S+) ?(.*)$')
    if key then
      item[key] = value
    elseif item.worktree then
      if not item.bare and not item.prunable then
        items[#items + 1] = {
          path = item.worktree,
          head = item.HEAD,
          branch = item.branch and item.branch:gsub('^refs/heads/', '') or '(detached)',
        }
      end
      item = {}
    end
  end
  return items
end

--- Add each worktree's last commit, then sort the newest first.
function M.add_commits(items, log)
  local commits = {}
  for _, line in ipairs(vim.split(log, '\n', { trimempty = true })) do
    local sha, time, date, subject = line:match('^(%x+)\t(%d+)\t(%S+)\t(.*)$')
    if sha then
      commits[sha] = { time = tonumber(time), text = date .. '  ' .. subject }
    end
  end
  for _, item in ipairs(items) do
    local commit = commits[item.head] or { time = 0, text = 'no commits' }
    item.time, item.commit = commit.time, commit.text
  end
  table.sort(items, function(a, b)
    if a.time ~= b.time then
      return a.time > b.time
    end
    return a.path < b.path
  end)
  return items,
    align(vim.tbl_map(function(item)
      return { item.branch, vim.fn.fnamemodify(item.path, ':~'), item.commit }
    end, items))
end

--- Open a list in a new tab. `load` calls back with items and one line per item,
--- or nil and an error.
local function show(title, load, on_pick)
  local origin = vim.api.nvim_get_current_tabpage()
  vim.cmd('tabnew')
  local buf = vim.api.nvim_get_current_buf()
  local win = vim.api.nvim_get_current_win()
  vim.bo[buf].buftype = 'nofile'
  vim.bo[buf].bufhidden = 'wipe'
  vim.bo[buf].swapfile = false
  vim.bo[buf].filetype = 'tuicr-list'
  vim.wo[win].wrap = false
  vim.wo[win].cursorline = true

  local items = {}
  local function render(message, lines)
    if not vim.api.nvim_buf_is_valid(buf) then
      return
    end
    local header = title .. '    Enter: review  r: refresh  q: close  g?: help'
    vim.bo[buf].modifiable = true
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, { header, message, unpack(lines or {}) })
    vim.bo[buf].modifiable = false
    if #items > 0 and vim.api.nvim_win_is_valid(win) and vim.api.nvim_win_get_buf(win) == buf then
      vim.api.nvim_win_set_cursor(win, { HEADER_LINES + 1, 0 })
    end
  end
  local function refresh()
    items = {}
    render('Loading...')
    load(function(loaded, lines, note)
      if not loaded then
        render('Error: ' .. one_line(lines))
        return
      end
      items = loaded
      render(note or (#items == 0 and 'Nothing found.' or ''), lines)
    end)
  end
  local function close()
    vim.api.nvim_buf_delete(buf, { force = true })
    require('tuicr').focus_tab(origin)
  end

  vim.keymap.set('n', 'q', close, { buffer = buf, nowait = true })
  vim.keymap.set('n', 'r', refresh, { buffer = buf, nowait = true })
  vim.keymap.set('n', 'g?', '<Cmd>help tuicr-lists<CR>', { buffer = buf })
  vim.keymap.set('n', '<CR>', function()
    local item = items[vim.api.nvim_win_get_cursor(0)[1] - HEADER_LINES]
    if item then
      on_pick(item, close)
    end
  end, { buffer = buf })
  refresh()
end

function M.prs(repo, cwd)
  local cmd = {
    'gh',
    'pr',
    'list',
    '--limit',
    tostring(PR_LIMIT),
    '--json',
    'number,title,author,headRefName,isDraft,url',
  }
  if repo then
    vim.list_extend(cmd, { '--repo', repo })
  end
  show('Open PRs: ' .. (repo or vim.fs.basename(cwd)), function(done)
    run(cmd, cwd, function(output, err)
      if not output then
        done(nil, err)
        return
      end
      local items, lines = M.parse_prs(output)
      done(
        items,
        lines,
        #items == PR_LIMIT and ('Showing the newest %d PRs only.'):format(PR_LIMIT) or nil
      )
    end)
  end, function(pr, close)
    close()
    require('tuicr').open({ 'pr', pr.url }, cwd)
  end)
end

--- Tuicr arguments for all of a worktree's work, or nil and the reason.
function M.worktree_args(path)
  local function git(...)
    local result = vim.system({ 'git', ... }, { cwd = path, text = true, timeout = 10000 }):wait()
    return result.code == 0 and vim.trim(result.stdout) or nil
  end
  local status = git('status', '--porcelain')
  if not status then
    return nil, 'git status failed in ' .. path
  end
  local base
  for _, branch in ipairs({ 'origin/HEAD', 'origin/main', 'main' }) do
    base = base or git('merge-base', branch, 'HEAD')
  end
  if not base then
    return nil, 'could not find the default branch for ' .. path
  end

  local args = {}
  if git('rev-parse', 'HEAD') ~= base then
    args = { '-r', base .. '..HEAD' }
  end
  if status ~= '' then
    args[#args + 1] = '-w'
  end
  if #args == 0 then
    return nil, 'nothing to review in ' .. path
  end
  return args
end

function M.worktrees(cwd)
  show('Worktrees: ' .. vim.fs.basename(cwd), function(done)
    run({ 'git', 'worktree', 'list', '--porcelain', '-z' }, cwd, function(output, err)
      if not output then
        done(nil, err)
        return
      end
      local items = M.parse_worktrees(output)
      local cmd =
        { 'git', 'log', '--no-walk', '--ignore-missing', '--format=%H%x09%ct%x09%cs%x09%s' }
      for _, item in ipairs(items) do
        -- A branch with no commits has an all-zero HEAD, which git log rejects.
        if item.head:match('[^0]') then
          cmd[#cmd + 1] = item.head
        end
      end
      run(cmd, cwd, function(log, log_err)
        if not log then
          done(nil, log_err)
          return
        end
        done(M.add_commits(items, log))
      end)
    end)
  end, function(item, close)
    local args, err = M.worktree_args(item.path)
    if not args then
      require('tuicr').error(err)
      return
    end
    close()
    require('tuicr').open(args, item.path)
  end)
end

return M
