# Neovim Configuration

Personal Neovim configuration by Unique Divine. This configuration is built on
lazy.nvim and provides a modern, modular setup for software development.

## Contents

<!-- toc -->
- [Structure](#structure)
- [Key Features](#key-features)
  - [Core Functionality](#core-functionality)
  - [Themes](#themes)
  - [Plugins](#plugins)
- [Installation](#installation)
  - [Prerequisites](#prerequisites)
  - [Setup](#setup)
- [Key Mappings](#key-mappings)
  - [General](#general)
  - [Telescope (Fuzzy Finder)](#telescope-fuzzy-finder)
  - [LSP](#lsp)
  - [Git](#git)
- [Configuration](#configuration)
  - [Adding Plugins](#adding-plugins)
  - [Customizing Settings](#customizing-settings)
  - [Editing Structured Secrets With pass](#editing-structured-secrets-with-pass)
  - [Markdown language server](#markdown-language-server)
  - [Images in Markdown](#images-in-markdown)
  - [Format on Save](#format-on-save)
  - [Lua Types and Formatting](#lua-types-and-formatting)
  - [Testing the Config](#testing-the-config)
  - [Mason packages](#mason-packages)
- [Learning Resources](#learning-resources)
- [Notes](#notes)
<!-- tocstop -->

## Structure

**Neovim Verison:** [0.12.2](https://github.com/neovim/neovim/releases/tag/v0.12.2)

```
nvim/
├── init.lua              # Main entry point
├── mason-health.lua      # Read-only Mason lock health check
├── mason.lock            # Pinned Mason package versions
├── marksman.toml         # Global marksman config, linked to ~/.config/marksman
├── lua/
│   └── core/            # Core configuration modules
│       ├── debug-dap.lua        # DAP plugin spec and setup
│       ├── harpoon.lua          # File navigation
│       ├── lazy-plugins.lua     # Additional lazy plugins
│       ├── lsp.lua              # LSP plugin spec and setup
│       ├── mason-lock.lua        # Mason lock refresh and restore commands
│       ├── snippets.lua         # Code snippets
│       ├── specs/               # Lazy specs: cmp, fmt, comment
│       ├── telescope.lua        # Fuzzy finder
│       ├── treesitter.lua       # Syntax highlighting
│       └── vim.lua              # Vim options and keymaps
├── tuicr.nvim/          # Local plugin for the :Tuicr command
└── kickstart.md         # Original kickstart.nvim README (archived)
```

## Key Features

### Core Functionality
- **LSP Support:** Full Language Server Protocol support with mason.nvim for
  automatic LSP installation
- **Autocompletion:** nvim-cmp with LuaSnip for snippet support
- **Debugging:** nvim-dap with Go debugging utilities
- **Fuzzy Finding:** Telescope for files, buffers, and live grep
- **Syntax Highlighting:** Tree-sitter for accurate syntax highlighting
- **Git Integration:** Gitsigns for inline git blame and hunk navigation

### Themes

Press `Super + Ctrl + T` to choose an Omarchy theme. Neovim follows the
desktop at startup and while open. For example, `omarchy theme set flexoki-light`
selects Catppuccin Latte in Neovim. `omarchy theme set nord` selects OneDark Deep.

Without Omarchy, Neovim defaults to dark. Edit the light and dark choices in
[color_theme.lua](lua/core/color_theme.lua). Cycle OneDark styles with `<leader>ts`.

### Plugins

Core plugins installed via lazy.nvim:

- **Git:** vim-fugitive, vim-rhubarb, gitsigns.nvim
- **LSP:** nvim-lspconfig, mason.nvim, mason-lspconfig.nvim, fidget.nvim,
  neodev.nvim
- **Rust:** rust-tools.nvim, symbols-outline.nvim
- **Completion:** nvim-cmp, cmp-nvim-lsp, LuaSnip, friendly-snippets
- **Debug:** nvim-dap, nvim-dap-go, nvim-dap-ui, nvim-dap-virtual-text
- **UI:** which-key.nvim, lualine.nvim, indent-blankline.nvim
- **Editor:** vim-commentary, Comment.nvim, vim-sleuth
- **Search:** telescope.nvim, telescope-fzf-native.nvim
- **Syntax:** nvim-treesitter, nvim-treesitter-textobjects,
  nvim-ts-context-commentstring

## Installation

### Prerequisites

1. **[Neovim 0.12.2+](https://github.com/neovim/neovim/releases/tag/stable)**
   ```bash
   nvim --version
   ```

2. **Git**

3. **Build tools** (for telescope-fzf-native):
   - Linux: `make`, `gcc`
   - macOS: Xcode Command Line Tools
   - Windows: CMake, Microsoft C++ Build Tools

4. **Ripgrep** (for Telescope live grep):
   ```bash
   # macOS
   brew install ripgrep

   # Ubuntu/Debian
   apt install ripgrep
   ```

### Setup

If using this dotfiles repo structure:

1. Clone the dotfiles repo (if not already done)
2. Create a symlink to the nvim config:
   ```bash
   ln -s /path/to/dotfiles/nvim ~/.config/nvim
   ```

3. Start Neovim:
   ```bash
   nvim
   ```

4. lazy.nvim will automatically install all plugins on first run

5. Wait for installations to complete, then restart Neovim

## Key Mappings

Leader key: `<Space>`

### General
- `<leader>ts` - Toggle theme style (OneDark styles)

### Telescope (Fuzzy Finder)
See `lua/core/telescope.lua` for complete mappings

### LSP
See `lua/core/lsp.lua` for complete mappings

### Git
- `]c` - Next hunk
- `<leader>ph` - Preview hunk

### Review
Command `:Tuicr` reviews the current file or Oil folder with tuicr. It also
opens diffs, pull requests, and worktrees. See
[tuicr.nvim](tuicr.nvim/README.md).

## Configuration

### Adding Plugins

Add plugins to the `lazyPlugins` table in `init.lua`:

```lua
local lazyPlugins = {
  -- Your new plugin
  {
    'author/plugin-name',
    config = function()
      require('plugin-name').setup {}
    end
  },
  -- ... existing plugins
}
```

### Customizing Settings

- **Vim options:** Edit `lua/core/vim.lua`
- **LSP settings:** Edit `lua/core/lsp.lua`
- **Keymaps:** Distributed across relevant config files
- **Theme colors:** Edit the Catppuccin and OneDark settings in `init.lua`

### Editing Structured Secrets With pass

Name structured password-store entries with their format, such as
`service/config.json` or `service/credentials.toml`. The `pass edit` command
decrypts the entry to a temporary file and appends `.txt`, so Neovim sees a
name ending in `.json.txt` or `.toml.txt`.

The file-type rule in `lua/core/vim.lua` removes the final `.txt` for
detection and asks Neovim to detect the remaining filename normally. This
enables language highlighting and the configured language tools without
renaming the temporary file that pass reads back for encryption. LSP
attachment still depends on the server's configuration and workspace rules.

The rule applies to any double-extension filename ending in `.txt`. Ordinary
text files and unrecognized inner extensions retain normal detection.

### Markdown language server

Mason installs marksman, and `marksman.toml` in this directory links to
`~/.config/marksman/config.toml`. It turns on `incremental_references`,
because full reference rebuilds on large repos like boku take seconds and
crash marksman when a completion request arrives mid-rebuild. It also raises
completion candidates from 50 to 500. cmp skips its `path` source in Markdown
buffers, so `/` completes repo-root links instead of filesystem paths. See
[#131](https://github.com/Unique-Divine/dotfiles/issues/131).

#### Try fastmd-lsp

With the release executable on PATH, opt in for one Neovim process.

```sh
FASTMD_LSP=1 nvim README.md
```

For lowercase `.md` files inside a Git checkout, Neovim starts
`fastmd-lsp server` at the nearest `.git` directory or worktree marker
and skips Marksman for that buffer. The executable is installed separately
from Mason. If it is missing, Neovim warns and keeps Marksman enabled.
MDX and files outside Git keep the usual Marksman behavior.

Use `:checkhealth vim.lsp` to check the attached clients. Start Neovim
without the variable to return to Marksman. Run `just test-fastmd` to
exercise both configurations using the installed plugins and servers.

### Images in Markdown

Plugin `snacks.nvim` draws images inline. File `lua/core/specs/snacks-image.lua`
adds two things through the plugin's own settings:

- **Paths.** An image path is tried from the note's folder, then the note's Git
  root, then as written. Links such as `/docs/chart.svg` work from any starting
  folder.
- **SVG colors.** The SVG converter, librsvg,
  [doesn't support CSS `var()`](https://gitlab.gnome.org/GNOME/librsvg/-/work_items/459)
  and draws those fills black. Neovim shows a copy with the colors written in,
  saved under `~/.cache/nvim/svg-vars/`. The first value of each variable wins,
  so an SVG that lists its dark colors first comes out dark.

#### Known Issue: Images Go Blank in herdr

After you scroll through several image-heavy notes in one Neovim, images in the
earlier notes can come back blank. One note with seven images, and another with
twelve, kept all of theirs.

- **Cause.** herdr keeps 64 MiB of decoded images per pane and drops the oldest
  first (constant `KITTY_IMAGE_STORAGE_LIMIT_BYTES` in
  `herdr/crates/ghostty-vt/src/lib.rs`). `snacks.nvim` assumes 200 MB, so it
  doesn't know to send them again.
- **Outside herdr.** The same notes kept their images in Ghostty alone.
- **Current limit on size.** SVGs are drawn at most 1280 pixels wide, so a
  1280x720 slide takes 3.5 MiB instead of 14 MiB.
- **Proposed fix, not tested.** Raise the herdr limit to about 256 MiB. Each
  pane could then use more memory.

### Format on Save

File [`fmt.lua`](lua/core/specs/fmt.lua) sets up every formatter, through
[conform.nvim](https://github.com/stevearc/conform.nvim). Each file gets one:

- **JavaScript, TypeScript, Vue, GraphQL and YAML:** Prettier
- **Lua:** StyLua
- **Everything else:** its language server, such as gopls or rust-analyzer

Prettier and StyLua use the settings of the project a file is in:

1. If the project has settings, they apply.
2. If the file is in a Git repo without settings, it is left alone.
3. If the file is outside any repo, the personal defaults in `fmt.lua` apply.

Commands:

- `:FormatToggle` turns format on save off or on, for every language.
- `:Format` formats the current file once.
- `:ConformInfo` shows which formatter applies to this file, and recent errors.

### Lua Types and Formatting

These commands cover the Neovim and Hyprland Lua. Run them from dotfiles.

- `just lua-check` checks types with lua-language-server, which Mason installs.
- `just lua-fmt` formats with StyLua, which mise installs. Neovim also runs it
  on save. `just lua-fmt-check` only lists what would change.
- `just lua-types-sync` copies Hyprland's types into dotfiles. Run it when
  `just lua-check` says they differ from the installed version.

Types go in comments that start with three dashes:

```lua
--- Move between diagnostics.
---@param count integer Positive moves forward, negative moves backward.
---@return boolean
local function jump(count)
```

[LuaLS Annotations](https://luals.github.io/wiki/annotations/) lists every tag.
`:help lua-guide` introduces Lua in Neovim.

Each config has a `.luarc.json` that names its Lua version and types. When you
use a new plugin's types, add its `lua` directory to
[the Neovim one](.luarc.json). The checker misses some mistakes, such as a
misspelled Hyprland setting, so also run `hyprctl configerrors` after editing
that config.

### Testing the Config

`just test-nvim-config` starts this config with the installed plugins and
checks what it does: shortcuts, snippets, formatters and completion. Add a check
there for a bug the type checker can't see, such as a misspelled plugin option.
CI does not run it, because it needs the plugins and `ts_ls`.

### Mason packages

This configuration adds two commands around Mason's installed packages. The
file `mason.lock` stores one `package@version` entry per installed package. It
is a snapshot of the tools used by this Neovim configuration, not a list of
LSP servers configured in `lua/core/lsp.lua`.

Mason installs native binaries only, such as marksman, gopls, and
lua-language-server. JavaScript language servers and prettier come from
`bun/global/package.json`, because these dotfiles install no npm for Mason to
use. `lua/core/bun-lsp.lua` enables those servers. To add one, pin it in
`bun/global/package.json`, run `just bun-lock` and `just bun-sync`, and add its
nvim-lspconfig name to `bun-lsp.lua`. `just health` fails if a Mason package
needs an installer that cannot run.

Use the `:MasonLock` command after installing, upgrading, or removing a Mason
package:

```vim
:MasonLock
```

The command reads the installed packages from Mason, records their exact
versions, sorts the entries, and rewrites `mason.lock`. It skips packages that
Mason no longer recognizes, so review the command's warnings and the Git diff
before committing the updated lock file.

Use the `:MasonRestore` command to install packages that are listed in
`mason.lock` but missing from the local Mason directory:

```vim
:MasonRestore
```

The command refreshes the Mason registry and installs the exact version of each
package recorded in the lock file. It replaces installed packages whose
versions do not match. It leaves packages that are absent from the lock file
installed.

From the dotfiles repository, run the headless wrapper when setting up another
machine:

```bash
just nvim-mason-restore
```

The `just nvim-mason-restore` command starts Neovim with the normal
configuration, runs `:MasonRestore`, waits for headless installs to finish,
and exits with a failure status if the restore cannot match the lock file.
Install Go with `just i-brew` and make it available on PATH for the Delve and
gopls installers. The wrapper uses the selected Go toolchain's `GOROOT` and
exports it for Mason. JavaScript tools come from the Bun lockfile through
`just bun-sync`.

The `just health` command performs a read-only check against `mason.lock`. It
reports missing packages and version mismatches as errors, and reports extra
installed packages as warnings. A fresh noninteractive Zsh login checks that
Mason's bin directory provides the executables listed in the locked receipts.
Run `just health` from managed Zsh to also check the PATH headless Neovim
inherits, including changes made during interactive startup. Earlier tools on
PATH keep their precedence. Stock Bash can still run the receipt, installer,
and noninteractive Zsh checks during setup. The checker runs without loading
the Neovim configuration or installing language servers.

A typical setup or update looks like this:

1. Install or update packages through Mason
1. Run :MasonLock and review nvim/mason.lock
1. Commit the lock file, then run just nvim-mason-restore on another machine
1. Run just health to check the installed versions


## Learning Resources

If you're new to Lua or Neovim:

- [Lua Basics](https://learnxinyminutes.com/docs/lua/)
- `:help lua-guide` - Neovim's Lua integration guide
- `:help` - Neovim's built-in help system

## Notes

- This configuration started from
  [kickstart.nvim](https://github.com/nvim-lua/kickstart.nvim) and has been
  customized
- The original kickstart README is preserved in `kickstart.md`
- Configuration is modular - each feature is in its own file under `lua/core/`
- Mason will auto-install configured LSPs on first run
