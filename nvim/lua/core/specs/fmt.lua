-- core/specs/fmt.lua
--
-- Every formatter that runs on save. https://github.com/stevearc/conform.nvim
--
-- Prettier and StyLua leave a file alone when it is in a Git repo that has no
-- settings for them, since that code follows someone else's style. A file
-- outside any repo gets the personal defaults below. Languages not listed here
-- use their language server.

local personal_defaults = {
  prettier = { '--no-semi' },
  stylua = { '--config-path', vim.fn.stdpath('config') .. '/.stylua.toml' },
}

--- Find the directory with the Prettier settings that apply to a file.
---@param self conform.JobFormatterConfig
---@param ctx conform.Context
---@return string?
local function prettier_root(self, ctx)
  return vim.fs.root(ctx.dirname, function(name)
    return name:find('^%.prettierrc') ~= nil or name:find('^prettier%.config%.') ~= nil
  end) or require('conform.formatters.prettierd').cwd(self, ctx) -- package.json
end

--- Find the directory with the StyLua settings that apply to a file.
---@param ctx conform.Context
---@return string?
local function stylua_root(_, ctx)
  return vim.fs.root(ctx.dirname, { '.stylua.toml', 'stylua.toml' })
end

---@param find_root fun(self: conform.JobFormatterConfig, ctx: conform.Context): string?
---@param defaults string[] arguments for a file outside any repo
---@return conform.FormatterConfigOverride
local function project_formatter(find_root, defaults)
  return {
    cwd = find_root,
    condition = function(self, ctx)
      return find_root(self, ctx) ~= nil or vim.fs.root(ctx.dirname, '.git') == nil
    end,
    prepend_args = function(self, ctx)
      return find_root(self, ctx) and {} or defaults
    end,
  }
end

-- `never` keeps the language server from formatting a file that Prettier or
-- StyLua left alone.
local prettier = { 'prettier', lsp_format = 'never' }

--- @type LazyPluginSpec
local plugin_spec = {
  'stevearc/conform.nvim',
  event = 'BufWritePre',
  cmd = { 'ConformInfo', 'Format', 'FormatToggle' },
  ---@module 'conform'
  ---@type conform.setupOpts
  opts = {
    formatters_by_ft = {
      javascript = prettier,
      javascriptreact = prettier,
      typescript = prettier,
      typescriptreact = prettier,
      vue = prettier,
      graphql = prettier,
      yaml = prettier,
      lua = { 'stylua', lsp_format = 'never' },
    },
    formatters = {
      prettier = project_formatter(prettier_root, personal_defaults.prettier),
      stylua = project_formatter(stylua_root, personal_defaults.stylua),
    },
    default_format_opts = { lsp_format = 'fallback', timeout_ms = 3000 },
    format_on_save = function()
      return vim.g.format_on_save and {} or nil
    end,
  },
  init = function()
    vim.g.format_on_save = true
  end,
  config = function(_, opts)
    require('conform').setup(opts)

    vim.api.nvim_create_user_command('Format', function()
      require('conform').format()
    end, { desc = 'Format this file' })

    vim.api.nvim_create_user_command('FormatToggle', function()
      vim.g.format_on_save = not vim.g.format_on_save
      vim.notify('Format on save: ' .. (vim.g.format_on_save and 'on' or 'off'))
    end, { desc = 'Turn format on save on or off, for every language' })
  end,
}

return plugin_spec
