-- Finds the image, including "/epics/..." paths that start at the Git root.
-- Returns SVGs as a copy named by content, so an edited file gets a new picture.
-- librsvg ignores CSS var(), so fills turn black. The copy has the first
-- (light) value of each variable written in.
local function resolve(file, src)
  if src:find('^%w%w+://') then
    return
  end
  local dir = vim.fs.dirname(file)
  local root = vim.fs.root(file, '.git') or dir
  local path
  for _, try in ipairs({ dir .. '/' .. src, root .. '/' .. src, src }) do
    try = vim.fs.normalize(try)
    if vim.fn.filereadable(try) == 1 then
      path = try
      break
    end
  end
  if not path or not path:find('%.svg$') then
    return path
  end

  local svg = table.concat(vim.fn.readfile(path), '\n')
  local vars = {}
  for name, value in svg:gmatch('(%-%-[%w-]+)%s*:%s*([^;}]+)') do
    vars[name] = vars[name] or value
  end
  svg = svg:gsub('var%(%s*(%-%-[%w-]+)[^)]*%)', vars)
  local cache = vim.fn.stdpath('cache') .. '/svg-vars'
  vim.fn.mkdir(cache, 'p')
  local out = ('%s/%s.svg'):format(cache, vim.fn.sha256(svg):sub(1, 16))
  if vim.fn.filereadable(out) == 0 then
    vim.fn.writefile(vim.split(svg, '\n'), out)
  end
  return out
end

return {
  'folke/snacks.nvim',
  ft = { 'markdown', 'html' },
  opts = {
    image = {
      enabled = true,
      resolve = resolve,
      -- Herdr keeps 64 MiB of decoded pixels per pane, then drops the oldest
      -- image. Snacks shows at most 80 columns, which 1280 pixels fill.
      convert = {
        magick = {
          vector = { '-density', 192, '{src}[{page}]', '-resize', '1280x>' },
        },
      },
    },
  },
}
