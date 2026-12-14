# Linux Desktop Config Backups

This directory holds userbox's desktop config snapshots. Put config for a
Linux application in its own directory under `linux/`. Use `linux/ubuntu/`
for config tied to the Ubuntu session or distro. The `just sync` command
manages other dotfiles. Restore these snapshots explicitly.

The Ghostty config includes Ctrl+V for clipboard paste. Labwc starts Ghostty
and Herdr at login. The launcher under `ubuntu/autostart/` does the same in
userbox's Ubuntu GNOME session. Both launchers use `/home/ud/boku` and
`/home/ud/.local/bin/herdr`. Adjust those paths on another machine.

## Refresh the Snapshots

From the dotfiles repository root, copy the files you changed and review the
diff before committing.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
install -D -m 0644 "$config_dir/ghostty/config.ghostty" linux/ghostty/config.ghostty
install -D -m 0755 "$config_dir/labwc/autostart" linux/labwc/autostart
install -D -m 0644 "$config_dir/labwc/environment" linux/labwc/environment
install -D -m 0644 "$config_dir/labwc/rc.xml" linux/labwc/rc.xml
install -D -m 0644 "$config_dir/autostart/herdr-ghostty.desktop" \
  linux/ubuntu/autostart/herdr-ghostty.desktop
git diff -- linux/
```

## Restore on Linux

From the dotfiles repository root, compare any existing files against the
snapshots first. For example, compare the Ghostty config with `diff -u`.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
diff -u "$config_dir/ghostty/config.ghostty" linux/ghostty/config.ghostty
```

Run only the install commands for the apps or session you want to restore.
The `--backup=numbered` option saves any previous file beside its replacement
with a numbered suffix such as `.~1~`.

```sh
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
install -D -m 0600 --backup=numbered linux/ghostty/config.ghostty \
  "$config_dir/ghostty/config.ghostty"
install -D -m 0755 --backup=numbered linux/labwc/autostart "$config_dir/labwc/autostart"
install -D -m 0644 --backup=numbered linux/labwc/environment "$config_dir/labwc/environment"
install -D -m 0644 --backup=numbered linux/labwc/rc.xml "$config_dir/labwc/rc.xml"
install -D -m 0644 --backup=numbered linux/ubuntu/autostart/herdr-ghostty.desktop \
  "$config_dir/autostart/herdr-ghostty.desktop"
```

In Ghostty, press Ctrl+Shift+, to reload its config. Restore the autostart
files before the next login to launch the terminal in that session.
