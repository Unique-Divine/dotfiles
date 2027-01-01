local home = os.getenv("HOME")
o.launch_on_start(
  "/usr/bin/ghostty --maximize=true --working-directory="
    .. home
    .. "/boku -e "
    .. home
    .. "/.local/bin/herdr"
)
