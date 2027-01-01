local M = {}

-- Inspect the managed login's PATH without inheriting the caller's PATH.
-- NUL separators keep startup banners and spaces out of the result fields.
local login_probe = [=[
  bin_dir=${1:A}
  shift
  mason_path=
  for dir in "${path[@]}"; do
    dir=${dir:-.}
    if [[ "${dir:A}" == "$bin_dir" || "$dir" -ef "$bin_dir" ]]; then
      mason_path=$dir
      break
    fi
  done
  printf '\0'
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
  local result = vim
    .system(argv, {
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
    })
    :wait(15000)
  local missing = (result.stdout or ''):match('%z(.*)$')
  if result.code ~= 0 or not missing then
    return { 'could not inspect executable discovery from a fresh Zsh login' }
  end

  local problems = {}
  for name in missing:gmatch('([^%z]+)%z') do
    problems[#problems + 1] = ('fresh Zsh login cannot find %s in %s'):format(name, bin_dir)
  end

  -- Stock Bash runs the clean-Zsh probe without using the managed Zsh PATH.
  if vim.env.DOTFILES_MANAGED_ZSH ~= '1' then
    return problems
  end

  -- Check the PATH Neovim inherited, allowing earlier tools to win lookup.
  local bin_stat = vim.uv.fs_stat(bin_dir)
  local directory
  for entry in vim.gsplit(vim.env.PATH or '', ':', { plain = true }) do
    entry = entry == '' and '.' or entry
    local entry_stat = vim.uv.fs_stat(entry)
    if
      bin_stat
      and entry_stat
      and entry_stat.dev == bin_stat.dev
      and entry_stat.ino == bin_stat.ino
    then
      directory = entry
      break
    end
  end
  for _, name in ipairs(executables) do
    if
      not directory
      or vim.fn.exepath(name) == ''
      or vim.fn.exepath(directory .. '/' .. name) == ''
    then
      problems[#problems + 1] = ('headless Neovim cannot find %s in %s on its inherited PATH'):format(
        name,
        bin_dir
      )
    end
  end
  return problems
end

return M
