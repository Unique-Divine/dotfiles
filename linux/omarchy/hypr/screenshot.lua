hl.unbind("PRINT")
-- Only this shortcut uses the local build. PATH falls back to stock Omasnap.
o.bind(
  "CTRL + HOME",
  "Screenshot",
  'PATH="$HOME/.local/lib/ud-omasnap:$PATH" omarchy-capture-screenshot'
)
