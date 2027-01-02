--- core/lsp.lua
---
--- Language Server Protocol (LSP)
--- See: https://microsoft.github.io/language-server-protocol/
---
--- Eager Lazy spec. require() of this file only builds the spec; Lazy calls
--- plugin_config when nvim-lspconfig loads.

--- Move between diagnostics and show the one under the cursor.
---@param count integer Positive moves forward, negative moves backward.
local function jump_diagnostic(count)
  vim.diagnostic.jump {
    count = count,
    on_jump = function(_, bufnr)
      vim.diagnostic.open_float { bufnr = bufnr, scope = 'cursor', focus = false }
    end,
  }
end

--- Runs when an LSP client connects to a buffer.
---@param client vim.lsp.Client
---@param bufnr integer
local on_attach = function(client, bufnr)
  ---@param keys string Keymap definition. Ex.: '<leader>rn', 'gd'.
  ---@param func function|string Function or command after the keymap.
  ---@param desc string Description of what the command does.
  local nmap = function(keys, func, desc)
    if desc then desc = 'LSP: ' .. desc end
    ---@type table|nil
    local opts = { buffer = bufnr, desc = desc }
    vim.keymap.set('n', keys, func, opts)
  end

  nmap('<leader>rn', vim.lsp.buf.rename, '[R]e[n]ame')
  nmap('<leader>ca', vim.lsp.buf.code_action, '[C]ode [A]ctions')

  nmap('gd', vim.lsp.buf.definition, '[G]oto [D]efinition')
  nmap('gT', vim.lsp.buf.type_definition, '[G]oto [T]ype definition')
  nmap('gr', require('telescope.builtin').lsp_references, '[G]oto [R]eferences')
  nmap('gI', vim.lsp.buf.implementation, '[G]oto [I]mplementation')

  -- Diagnostic keymaps
  nmap('<leader>df', function()
    jump_diagnostic(1)
  end, '[D]iagnostic [F]orward')
  nmap('<leader>dF', function()
    jump_diagnostic(-1)
  end, '[D]iagnostic un-[F]orward')
  nmap('<leader>dl', require('telescope.builtin').diagnostics, '[D]iagnostics [L]ist')

  nmap('<leader>ds', require('telescope.builtin').lsp_document_symbols, '[D]ocument [S]ymbols')
  nmap(
    '<leader>ws',
    require('telescope.builtin').lsp_dynamic_workspace_symbols,
    '[W]orkspace [S]ymbols'
  )

  nmap('K', vim.lsp.buf.hover, 'Hover Documentation')
  nmap('<A-k>', vim.lsp.buf.signature_help, 'Signature Documentation')

  nmap('gD', vim.lsp.buf.declaration, '[G]oto [D]eclaration')
  nmap('<leader>wa', vim.lsp.buf.add_workspace_folder, '[W]orkspace [A]dd Folder')
  nmap('<leader>wr', vim.lsp.buf.remove_workspace_folder, '[W]orkspace [R]emove Folder')
  nmap('<leader>wl', function()
    print(vim.inspect(vim.lsp.buf.list_workspace_folders()))
  end, '[W]orkspace [L]ist Folders')

  if client:supports_method('textDocument/inlayHint', bufnr) then
    vim.lsp.inlay_hint.enable(true, { bufnr = bufnr })
  end
end

-- Set before rustaceanvim loads. rustaceanvim reads this global at load.
-- https://github.com/mrcjkb/rustaceanvim
vim.g.rustaceanvim = {
  server = {
    default_settings = {
      ['rust-analyzer'] = {
        check = {
          command = 'clippy',
        },
      },
    },
  },
}

-- Native servers mason-lspconfig should install. JavaScript servers come from
-- bun/global/package.json instead; see core/bun-lsp.lua. See:
-- https://github.com/mason-org/mason-lspconfig.nvim#available-lsp-servers
local lsp_servers_mason = {
  -- clangd = {},
  gopls = {},
  -- pyright = {},
  -- rust_analyzer = {}, -- do not manage rust-analyzer with mason.

  lua_ls = {
    Lua = {
      workspace = { checkThirdParty = false },
      telemetry = { enable = false },
      diagnostics = {
        disable = { 'unused-local' },
      },
    },
  },
}

-- Only index Markdown inside a Git checkout. The nearest .git marker
-- also handles a linked worktree whose marker is a file.
local function fastmd_root(bufnr)
  if vim.bo[bufnr].filetype ~= 'markdown' then return end
  if not vim.api.nvim_buf_get_name(bufnr):match('%.md$') then return end
  return vim.fs.root(bufnr, '.git')
end

local function setup_fastmd()
  if vim.env.FASTMD_LSP ~= '1' then return end
  if vim.fn.executable('fastmd-lsp') ~= 1 then
    vim.notify(
      'FASTMD_LSP=1 but fastmd-lsp is missing from PATH. Keeping Marksman.',
      vim.log.levels.WARN
    )
    return
  end

  -- Leave Marksman enabled through Mason. Calling on_dir() without a
  -- path preserves nvim-lspconfig's root markers for the other buffers.
  vim.lsp.config('marksman', {
    root_dir = function(bufnr, on_dir)
      if not fastmd_root(bufnr) then on_dir() end
    end,
  })
  vim.lsp.config('fastmd_lsp', {
    cmd = { 'fastmd-lsp', 'server' },
    filetypes = { 'markdown' },
    root_dir = function(bufnr, on_dir)
      local root = fastmd_root(bufnr)
      if root then on_dir(root) end
    end,
  })
  vim.lsp.enable('fastmd_lsp')
end

local function plugin_config()
  local capabilities = vim.lsp.protocol.make_client_capabilities()
  capabilities = require('cmp_nvim_lsp').default_capabilities(capabilities)

  -- mason-lspconfig 2.x: vim.lsp.config + automatic_enable.
  -- https://github.com/mason-org/mason-lspconfig.nvim
  vim.lsp.config('*', {
    capabilities = capabilities,
    on_exit = require('core/lsp-restart').on_exit,
  })

  -- An autocmd reaches every server. A shared `on_attach` in the '*' config
  -- does not: nvim-lspconfig's ts_ls config defines its own, which replaces it.
  vim.api.nvim_create_autocmd('LspAttach', {
    group = vim.api.nvim_create_augroup('lsp-on-attach', { clear = true }),
    callback = function(args)
      local client = vim.lsp.get_client_by_id(args.data.client_id)
      if client then on_attach(client, args.buf) end
    end,
  })

  vim.lsp.config('gopls', {
    cmd_env = {
      GOFLAGS = '-tags=pebbledb', -- 2025-11-07: Nibiru Go codebase
    },
  })

  vim.lsp.config('lua_ls', {
    settings = lsp_servers_mason.lua_ls,
  })

  setup_fastmd()
  require('mason-lspconfig').setup {
    ensure_installed = vim.tbl_keys(lsp_servers_mason),
    automatic_enable = {
      exclude = { 'rust_analyzer' },
    },
  }

  require('core/bun-lsp').setup()

  require('core/mason-lock').setup()

  require('core/mdtoc').setup()
end

--- @type LazyPluginSpec
local plugin_spec = {
  'neovim/nvim-lspconfig',
  lazy = false,
  dependencies = {
    { 'mason-org/mason.nvim', config = true },
    'mason-org/mason-lspconfig.nvim',
    { 'j-hui/fidget.nvim', tag = 'legacy', opts = {} },
    {
      'folke/lazydev.nvim',
      ft = 'lua',
      opts = {
        library = {
          { path = '${3rd}/luv/library', words = { 'vim%.uv' } },
        },
      },
    },
    { 'mrcjkb/rustaceanvim', version = '^7', ft = { 'rust' } },
    {
      'hedyhli/outline.nvim',
      config = function()
        require('outline').setup({})
      end,
    },
  },
  config = plugin_config,
}

return plugin_spec
