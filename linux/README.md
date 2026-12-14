# Linux Desktop Config Backups

This directory holds userbox's desktop config. Put config for a
Linux application in its own directory under `linux/`. Use `linux/ubuntu/`
for config tied to the Ubuntu session or distro.

## Ghostty

Edit [`ghostty/config.ghostty`](ghostty/config.ghostty) to change Ghostty
settings, including Ctrl+V for clipboard paste. On native Linux, `just sync`
links it at `${XDG_CONFIG_HOME:-$HOME/.config}/ghostty/config.ghostty`. It
saves any file or link it replaces beside the new link with a numbered suffix
such as `.~1~`. The `just health` command checks the link on the same hosts.

Press Ctrl+Shift+, in Ghostty to reload the config.

## Labwc and Ubuntu GNOME

Labwc starts Ghostty and Herdr at login. The launcher under
`ubuntu/autostart/` does the same in userbox's Ubuntu GNOME session. Both
launchers use `/home/ud/boku` and `/home/ud/.local/bin/herdr`. Adjust those
paths on another machine. Apply these snapshots manually.

### Refresh the Snapshots

From the dotfiles repository root, copy the files you changed and review the
diff before committing.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
install -D -m 0755 "$config_dir/labwc/autostart" linux/labwc/autostart
install -D -m 0644 "$config_dir/labwc/environment" linux/labwc/environment
install -D -m 0644 "$config_dir/labwc/rc.xml" linux/labwc/rc.xml
install -D -m 0644 "$config_dir/autostart/herdr-ghostty.desktop" \
  linux/ubuntu/autostart/herdr-ghostty.desktop
git diff -- linux/
```

### Restore the Snapshots

From the dotfiles repository root, compare any existing files against the
snapshots first. For example, compare the Labwc keybindings with `diff -u`.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
diff -u "$config_dir/labwc/rc.xml" linux/labwc/rc.xml
```

Run only the install commands for the apps or session you want to restore.
The `--backup=numbered` option saves any previous file beside its replacement
with a numbered suffix such as `.~1~`.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
install -D -m 0755 --backup=numbered linux/labwc/autostart "$config_dir/labwc/autostart"
install -D -m 0644 --backup=numbered linux/labwc/environment "$config_dir/labwc/environment"
install -D -m 0644 --backup=numbered linux/labwc/rc.xml "$config_dir/labwc/rc.xml"
install -D -m 0644 --backup=numbered linux/ubuntu/autostart/herdr-ghostty.desktop \
  "$config_dir/autostart/herdr-ghostty.desktop"
```

Restore the autostart files before the next login to launch the terminal in
that session.
