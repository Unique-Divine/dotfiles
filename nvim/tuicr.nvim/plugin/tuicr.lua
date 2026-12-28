vim.api.nvim_create_user_command('Tuicr', function(opts)
  require('tuicr').command(opts.fargs)
end, {
  desc = 'Review a file, folder, diff, PR or worktree with tuicr',
  force = true,
  nargs = '*',
  complete = function(lead, line)
    return require('tuicr').complete(lead, line)
  end,
})
