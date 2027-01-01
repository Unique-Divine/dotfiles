local M = {}

---@class tuicr.Context
---@field file? string Absolute path of the current file
---@field folder? string Absolute path of the folder shown in Oil
---@field cwd string Neovim's working directory

---@class tuicr.Action
---@field kind 'run'|'pr'|'wt'
---@field cwd string
---@field args? string[] Arguments for tuicr, when kind is 'run'
---@field save? boolean Save the current file first
---@field repo? string OWNER/REPO to list, when kind is 'pr'

function M.error(message)
  vim.notify('tuicr: ' .. message, vim.log.levels.ERROR)
end

--- Git root that owns `path`, or the nearest folder outside Git.
function M.root(path)
  local folder = vim.fn.isdirectory(path) == 1 and path or vim.fs.dirname(path)
  return vim.fs.root(folder, '.git') or folder
end

local function parse_pr(args, cwd)
  local repo
  local rest = {}
  local i = 1
  while i <= #args do
    local value = args[i]:match('^%-%-repo=(.*)$')
    if args[i] == '--repo' or args[i] == '-R' then
      i = i + 1
      value = args[i] or ''
    end
    if value then
      if not value:match('^[^%s/-][^%s/]*/[^%s]+$') then
        return nil, '--repo needs OWNER/REPO'
      end
      repo = value
    else
      rest[#rest + 1] = args[i]
    end
    i = i + 1
  end

  if #rest == 0 then
    return { kind = 'pr', repo = repo, cwd = cwd }
  end
  if repo then
    if not rest[1]:match('^%d+$') then
      return nil, 'use --repo with a PR number, or alone to list PRs'
    end
    rest[1] = repo .. '#' .. rest[1]
  end
  return { kind = 'run', args = { 'pr', unpack(rest) }, cwd = cwd }
end

---@param args string[]
---@param ctx tuicr.Context
---@return tuicr.Action?, string?
function M.parse(args, ctx)
  local here = M.root(ctx.folder or ctx.file or ctx.cwd)
  local first = args[1]
  if first == 'pr' then
    return parse_pr(vim.list_slice(args, 2), here)
  end
  if first == 'wt' then
    if #args > 1 then
      return nil, 'wt takes no arguments'
    end
    return { kind = 'wt', cwd = here }
  end
  if first and first:sub(1, 1) == '-' then
    return { kind = 'run', args = args, cwd = here, save = true }
  end

  local path
  if not first or first == '%' then
    path = ctx.folder or ctx.file
    if not path then
      return nil, 'nothing to review here; open a file or an Oil folder'
    end
  else
    path = vim.fs.normalize(first)
    if not vim.startswith(path, '/') then
      path = vim.fs.joinpath(ctx.cwd, path)
    end
    if not vim.uv.fs_stat(path) then
      return nil, ('no such file, folder or command: %s'):format(first)
    end
  end
  return {
    kind = 'run',
    args = { '--file', path, unpack(args, 2) },
    cwd = M.root(path),
    save = true,
  }
end

---@return tuicr.Context
function M.context()
  local ctx = { cwd = vim.fn.getcwd() }
  if vim.bo.filetype == 'oil' then
    ctx.folder = require('oil').get_current_dir()
  elseif vim.bo.buftype == '' then
    local name = vim.api.nvim_buf_get_name(0)
    if name ~= '' and not name:match('^%a[%w+.-]*://') then
      ctx.file = name
    end
  end
  return ctx
end

--- Return to `tab` after closing one of ours.
function M.focus_tab(tab)
  if vim.api.nvim_tabpage_is_valid(tab) then
    vim.api.nvim_set_current_tabpage(tab)
  end
end

--- Line to print before tuicr starts, or '' when it draws at once. `tuicr pr`
--- shows nothing until its gh calls finish.
function M.loading_line(args)
  if args[1] ~= 'pr' then
    return ''
  end
  return ('tuicr %s: loading from GitHub through gh. The screen stays empty until every call returns.'):format(
    table.concat(args, ' ')
  )
end

--- Run tuicr in a new terminal tab, with a shell underneath. Quitting tuicr
--- leaves the shell, and exiting the shell closes the tab.
function M.open(args, cwd)
  if vim.fn.executable('tuicr') ~= 1 then
    M.error('the tuicr command is not installed')
    return
  end
  local origin = vim.api.nvim_get_current_tabpage()
  vim.cmd('tabnew')
  local buf = vim.api.nvim_get_current_buf()
  local script = '[ -z "$1" ] || printf "%s\\n" "$1"; shift; tuicr "$@"; exec "${SHELL:-sh}"'
  vim.fn.jobstart({ 'sh', '-c', script, 'tuicr', M.loading_line(args), unpack(args) }, {
    term = true,
    cwd = cwd,
    on_exit = function()
      vim.schedule(function()
        local focused = vim.api.nvim_get_current_buf() == buf
        if vim.api.nvim_buf_is_valid(buf) then
          vim.api.nvim_buf_delete(buf, { force = true })
        end
        if focused then
          M.focus_tab(origin)
        end
        vim.cmd('checktime')
      end)
    end,
  })
  vim.cmd('startinsert')
end

---@param args string[]
function M.command(args)
  local ctx = M.context()
  local action, err = M.parse(args, ctx)
  if not action then
    M.error(err)
    return
  end
  if action.kind == 'pr' then
    require('tuicr.pick').prs(action.repo, action.cwd)
    return
  end
  if action.kind == 'wt' then
    require('tuicr.pick').worktrees(action.cwd)
    return
  end
  -- ctx.file is unset in Oil, where writing would apply renames and deletes.
  if action.save and ctx.file then
    local saved, reason = pcall(vim.cmd.update)
    if not saved then
      M.error('could not save the current file: ' .. tostring(reason))
      return
    end
  end
  M.open(action.args, action.cwd)
end

function M.complete(lead, line)
  local before = vim.split(line:sub(1, #line - #lead), '%s+', { trimempty = true })
  local words = {}
  if #before == 1 then
    words = { 'pr', 'wt' }
  elseif before[2] == 'pr' then
    words = { '--repo' }
  end
  local matches = vim.tbl_filter(function(word)
    return vim.startswith(word, lead)
  end, words)
  if #before == 1 then
    vim.list_extend(matches, vim.tbl_map(vim.fn.fnameescape, vim.fn.getcompletion(lead, 'file')))
  end
  return matches
end

return M
