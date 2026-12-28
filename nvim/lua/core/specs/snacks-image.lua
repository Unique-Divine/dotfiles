-- Finds the image, including "/epics/..." paths that start at the Git root.
-- librsvg ignores CSS var(), so fills turn black. An SVG that uses it gets a
-- copy with the first (light) value of each variable written in.
local function resolve(file, src)
  if src:find('^%w%w+://') then return end
  local dir = vim.fs.dirname(file)
  local roots = { vim.fn.getcwd(), dir, vim.fs.root(file, '.git') or dir }
  local path = vim.fn.filereadable(src) == 1 and src or nil
  for _, root in ipairs(roots) do
    if path then break end
    local try = vim.fs.normalize(root .. '/' .. src)
    path = vim.fn.filereadable(try) == 1 and try or nil
  end
  if not path or not path:find('%.svg$') then return path end

  local f = io.open(path, 'r')
  if not f then return path end
  local svg = f:read('*a')
  f:close()
  if not svg:find('var(--', 1, true) then return path end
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
      -- image. The default density of 192 makes one 1280x720 SVG 14 MiB.
      convert = { magick = { vector = { '-density', 96, '{src}[{page}]' } } },
    },
  },
}
