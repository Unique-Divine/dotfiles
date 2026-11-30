local M = {}

-- Inspect the managed login's PATH without inheriting the caller's PATH.
-- NUL separators keep startup banners and spaces out of the result fields.
local login_probe = [=[
  bin_dir=${1:A}
  shift
  mason_path=
  for dir in "${path[@]}"; do
    dir=${dir:-.}
    if [[ "${dir:A}" == "$bin_dir" ]]; then
      mason_path=$dir
      break
    fi
  done
  printf '\0%s\0%s\0' "$PWD" "$PATH"
  for name do
    if [[ -z "$mason_path" ]] || ! whence -p -- "$name" >/dev/null ||
        ! whence -p -- "$mason_path/$name" >/dev/null; then
      printf '%s\0' "$name"
    fi
  done
]=]

function M.problems(bin_dir, executables)
  local zsh = vim.fn.exepath('zsh')
  if zsh == '' then
    return { 'cannot check executable discovery without Zsh' }
  end
  bin_dir = vim.fs.abspath(bin_dir)
  local argv = { zsh, '-lc', login_probe, 'mason-health', bin_dir }
  vim.list_extend(argv, executables)
  local result = vim.system(argv, {
    clear_env = true,
    env = {
      HOME = vim.env.HOME,
      USER = vim.env.USER,
      LOGNAME = vim.env.LOGNAME,
      TERM = 'dumb',
      PATH = '/usr/sbin:/usr/bin:/sbin:/bin',
      ZDOTDIR = vim.env.ZDOTDIR,
      XDG_DATA_HOME = vim.env.XDG_DATA_HOME,
      NVIM_APPNAME = vim.env.NVIM_APPNAME,
      MASON = vim.env.MASON,
      MASON_ROOT = vim.env.MASON_ROOT,
    },
  }):wait(15000)
  local cwd, login_path, missing = (result.stdout or '')
    :match('%z([^%z]*)%z([^%z]*)%z(.*)$')
  if result.code ~= 0 or not cwd then
    return { 'could not inspect executable discovery from a fresh Zsh login' }
  end

  local problems = {}
  for name in missing:gmatch('([^%z]+)%z') do
    problems[#problems + 1] = ('fresh Zsh login cannot find %s in %s')
      :format(name, bin_dir)
  end

  -- Search the effective login PATH with Neovim, allowing an earlier
  -- executable from another manager to take precedence.
  local real_bin_dir = vim.uv.fs_realpath(bin_dir)
  local directories = {}
  local directory
  for entry in vim.gsplit(login_path, ':', { plain = true }) do
    if not vim.startswith(entry, '/') then
      entry = vim.fs.joinpath(cwd, entry)
    end
    directories[#directories + 1] = entry
    if real_bin_dir and vim.uv.fs_realpath(entry) == real_bin_dir then
      directory = entry
    end
  end
  local caller_path = vim.env.PATH
  vim.env.PATH = table.concat(directories, ':')
  for _, name in ipairs(executables) do
    if not directory or vim.fn.exepath(name) == ''
      or vim.fn.exepath(directory .. '/' .. name) == '' then
      problems[#problems + 1] = ('headless Neovim cannot find %s in %s on the login PATH')
        :format(name, bin_dir)
    end
  end
  vim.env.PATH = caller_path
  return problems
end

return M
