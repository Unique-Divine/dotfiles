local current = assert(vim.env.TEST_OMARCHY_CURRENT) .. '/'
local function switch(mode, scheme)
  vim.fn.writefile({ 'mode = "' .. mode .. '"' }, current .. 'theme/colors.toml')
  vim.fn.writefile({ mode }, current .. 'theme.name')
  if
    not vim.wait(3500, function()
      return vim.o.background == mode and vim.g.colors_name == scheme
    end)
  then
    print('Expected', scheme, 'got', vim.g.colors_name, vim.o.background)
    vim.cmd('cquit')
  end
end

switch('dark', 'onedark')
switch('light', 'catppuccin-latte')
