# Linux Desktop Config Backups

This directory holds userbox's desktop config. Put config for a
Linux application in its own directory under `linux/`. Use `linux/ubuntu/`
for config tied to the Ubuntu session or distro.

## Bash

Run `just sync` for the managed profiles, Starship, zoxide, ble.sh, fzf
bindings and completion files. The first install switches a Zsh login to
Bash. Later syncs respect the account shell. Run `exec zsh -l` to use Zsh
in one terminal. Keep local Bash shortcuts in `~/.bash_aliases`.

Interactive Bash keeps 100,000 commands in `~/.bash_history` and shares them
across panes. The first shell of the day removes older copies of repeated
commands. Run `histedit` to do that now and edit the file, one command per
line. Open panes remember deleted commands until you run `exec bash`. Start a
command with a space to keep it out of history.

Use `cd ...` to climb two
directories, `dirs -v` to list recent directories and `cd -1` to go back.
The first local terminal can prompt for SSH keys when the agent is empty.
Run `ssh_setup` to retry.

Use `open` with files, folders or URLs. Text, code, JSON and Markdown open in
nvim in the current pane. Images, PDFs, HTML, folders and URLs open in their
desktop apps.

On native Linux, `pbcopy` and `pbpaste` use `wl-copy` and `wl-paste` for text:
`pbcopy < notes.txt` copies a file and `pbpaste > notes.txt` saves the clipboard.

With an image copied, `pbpaste` prints the path of the copy Omarchy saved and
leaves the image on the clipboard. Run `pbpaste list` for the 10 newest copied
images or `pbpaste list 30` for more. Omarchy keeps the last 500 copied items,
so use `cp "$(pbpaste)" ~/Pictures/` to keep an image.

Programs that run `xclip` use the same clipboard through
[`bin/xclip`](../README.md#xclip-replacement), including for images.

## Ghostty

Edit [`ghostty/config.ghostty`](ghostty/config.ghostty) to change Ghostty
settings. On native Linux, `just sync`
links it at `${XDG_CONFIG_HOME:-$HOME/.config}/ghostty/config.ghostty`. It
saves any file or link it replaces beside the new link with a numbered suffix
such as `.~1~`. The `just health` command checks the link on the same hosts.

Ghostty clears its default shortcuts and earlier bindings. It handles font
zoom and reset, plus Ctrl+Shift+C/V for Omarchy's Super+C/V. Omarchy's emoji
and clipboard menus paste with Shift+Insert. Ctrl+V reaches the application
for image paste. Modified Enter keys use CSI-u so apps can distinguish them.
Check the active bindings with `ghostty +list-keybinds`.

### Omarchy on Userbox

On Omarchy, `just sync` links `~/.config/omarchy/shell.json` to
[the shell configuration](omarchy/shell.json). It contains the bar and dock
layout, widget settings, enabled plugins and idle timers in seconds. Review
`git diff -- linux/omarchy/shell.json` before pushing changes to this public
repository. Plugin installations and authentication data live separately.

On Omarchy, `just sync` links the [Mana widget](omarchy/plugins/ud.mana).
Add it with `omarchy bar put ud.mana --before omarchy.agents`. Click a meter
to check remaining usage and reset times. [Super+U](omarchy/hypr/mana.lua)
opens it too.

To include Grok in the bar when it reports a weekly or monthly allowance, run
`omarchy bar set ud.mana showGrokInBar true --json`. The default is `false`.

The [clipboard binding](omarchy/hypr/clipboard.lua) makes Super+V send Ctrl+V
for images. For text, Super+V uses Omarchy's universal paste action.

Ghostty also reads `~/.config/ghostty/config`, which Omarchy uses for
padding. Keep its theme include
`config-file = ?"~/.local/state/omarchy/current/theme/ghostty.conf"` so
the palette follows the desktop. Remove the local `font-family`,
`font-style`, and `font-size` entries so the managed `config.ghostty`
supplies GeistMono Nerd Font Mono at 10 pt. On first setup, sync adds Bash to the
local Ghostty config when it has no command. Herdr uses Bash too. Run `ghostty +validate-config`,
check the effective settings with `ghostty +show-config`, and apply them
with `omarchy restart terminal`. Set the desktop default with
`omarchy default terminal ghostty`.

Omarchy stores default apps per machine, outside this repository. To open text
and Markdown from Folio and other apps in nvim, run:

```sh
omarchy default editor nvim
xdg-mime default omarchy-launch-editor.desktop text/markdown
```

`just sync` sets the Superwhisper shortcuts in
[`sync-superwhisper.sh`](omarchy/sync-superwhisper.sh): Ctrl+Alt+Space starts
and stops dictation, and Ctrl+Escape cancels it. Escape stays free for Vim.
Edit that script to change them. Its other settings stay local.

The [userbox Herdr launcher](omarchy/hypr/herdr-autostart.lua) opens
maximized Ghostty in `~/boku` with Herdr at the next desktop login. For an immediate switch from Foot, run the following from
the desktop or a standalone terminal. Confirm Ghostty shows the live
Herdr panes before detaching the Foot client with `prefix+d`.

```sh
uwsm-app -- /usr/bin/ghostty --maximize=true --working-directory="$HOME/boku" -e "$HOME/.local/bin/herdr"
```

### Omarchy Hyprland Settings

Hyprland starts from `~/.config/hypr/hyprland.lua`. Keep Omarchy's copy of that
file. It loads Omarchy's defaults, then these files, which `just sync` links
into `~/.config/hypr`:

- [input.lua](omarchy/hypr/input.lua) sets up the keyboard and trackpad.
- [bindings.lua](omarchy/hypr/bindings.lua) loads the shortcut files beside it.
- [looknfeel.lua](omarchy/hypr/looknfeel.lua) sets window spacing and title bars.
- [autostart.lua](omarchy/hypr/autostart.lua) starts Herdr and sets environment
  variables.

After an edit, run [`just lua-check`](../nvim/README.md#lua-types-and-formatting)
and `hyprctl reload config-only`, then check `hyprctl configerrors`. Command `just health` reports a missing link. Omarchy
updates can edit these files through the links, so review `git diff` afterward.

Omarchy ignores [hyprland.conf](hypr/hyprland.conf), which is for the
[Ubuntu session](#hyprland).

### Omarchy Agent Console in Boku

Omarchy's `omarchy-agent` starts the Super+` console in `~/Work` and runs
`codex --approve-for-me`. With Codex as the default agent, the
[wrapper](omarchy/bin/omarchy-agent) opens the console's Ghostty in `~/boku`
and starts interactive Bash to load the linked `~/.bashrc` before it runs
`codex --no-daemon`. The `--inline` launch runs Codex in the calling
terminal. Other launches, such as `--agent` or `--session`, run the stock
script from `~/boku`.

Omarchy puts its own `bin` first on the `PATH` that Hyprland gives
keybindings, so a wrapper in `~/.local/bin` never runs. The
[bin overrides](omarchy/hypr/bin-overrides.lua) put `omarchy/bin` ahead of
it. After changing a wrapper, quit the agent in an open console so the next
Super+` starts a new one.

### Omarchy Screenshot Shortcut

The [screenshot binding](omarchy/hypr/screenshot.lua) moves Omarchy's
interactive screenshot picker from **Print** to **Ctrl+Home**. Click a
window to capture it or drag a region. With the local build, hold **Space**
while dragging to move the rectangle. Release **Space** to keep resizing.
Release the mouse to capture. Space outside a drag still shows recents.

Run `python3 linux/omarchy/omasnap/build.py` from dotfiles to build and
test [Omasnap v1.27.0](https://github.com/omacom/omasnap/tree/v1.27.0)
with the [selection patch](omarchy/omasnap/move-region.patch). This needs
Git, CMake, a C++ compiler and Omasnap's build dependencies. Only
**Ctrl+Home** prefers `~/.local/lib/ud-omasnap/omasnap`. Move that binary
aside to use the packaged version. Omarchy updates leave the local version
alone, so review the patch and bump the pinned revision for new releases.

### Omarchy Window Navigation

The [navigation bindings](omarchy/hypr/navigation.lua) let you use
**Super+H/J/K/L** to focus the window left, down, up, or right, and
**Super+Shift+H/J/K/L** to swap windows in those directions. Both
**Super+?** and **Super+/** open the keybindings menu. This replaces the
stock monitor scale-up and Passwords shortcuts on the slash key.

### Omarchy Keyboard and Trackpad

The [input settings](omarchy/hypr/input.lua) turn Caps Lock off and enable
natural scrolling. Swipe up with two fingers to reveal more of the page below.

### Omarchy Window Spacing

The [window settings](omarchy/hypr/looknfeel.lua) put windows against the
screen edges and bar, with 4 px between neighbors. Hyprland adds `gaps_in` to
each window, so set it to half the space you want.

### Omarchy Bar Clock

On Omarchy, `just sync` links the [clock plugin](omarchy/plugins/ud.clock/)
and selects it in the running desktop shell. The clock shows the local date,
kanji weekday, 24-hour time, and UTC offset, as in
`26-12-16 (水) 08:36 (UTC+7)`. The symlink points to the whole plugin
directory so Omarchy loads regular files inside it. If the shell is offline
during sync, run `just sync` again from the desktop to select the clock.
Edit the repo copy of `BarWidget.qml` to change the label.

### Omarchy SSD Swap

Use the [swap installer](omarchy/swap/install.ts) on machines with an
encrypted Btrfs root and a separate ext4 filesystem mounted at `/w` through
`/etc/fstab`. Each filesystem needs 24 GiB free before installation.
The installer reserves 16 GiB on each and leaves at least 8 GiB for other
files, before metadata overhead. This margin is a local choice.
Routine `just sync` skips disk allocation. Both TypeScript scripts use Bun
built-ins and Linux utilities. Neither needs a package install.

Run these commands from the dotfiles checkout. The first command checks
the mounts and systemd units. Review the free space before running the second.
On a fresh machine, `--run` repeats the checks under sudo before allocating
space. When both units exist, either command verifies them without changes.

```sh
bun linux/omarchy/swap/install.ts
bun linux/omarchy/swap/install.ts --run
```

Linux uses higher priorities first when assigning swap space.

| Area | Capacity on Userbox | Priority | Protection |
| --- | ---: | ---: | --- |
| Existing zram device | 8 GiB | 100 | Compressed pages in RAM |
| File `/swap/overflow` | 16 GiB | 50 | Root volume encryption |
| File `/w/.swap/overflow` | 16 GiB | 10 | Dedicated encrypted mapping with a fresh key per activation |

The [root swap unit](omarchy/swap/swap-overflow.swap) uses a separate
Btrfs subvolume so root snapshots exclude the active swapfile.
The [work swap service](omarchy/swap/work-swap.service) waits for the
`w.mount` unit. It opens the backing file as `/dev/mapper/ud_work_swap`
and formats that mapping for swap. The installer marks the root-owned
directory `/w/.swap` immutable because the desktop user owns its parent.
Exclude both swap paths from file backups. Neither area provides hibernation.

After a reboot, rerun the first command to verify the installed units,
encryption, sizes, and priorities. The command `swapon --show` may display
the encrypted device as `/dev/dm-N`. Use `lsblk` to match it to the mapping.
If installation stops partway through, inspect the existing paths and
unit logs before retrying. The installer refuses to overwrite them.

To disable both areas, first close heavy workloads. Check `free -h` and
`swapon --show` for enough available RAM to take the swapped pages back.

```sh
sudo systemctl disable --now work-swap.service swap-overflow.swap
swapon --show
```

This leaves the files allocated. To resume using them, run
`sudo systemctl enable --now swap-overflow.swap work-swap.service`.
To reclaim the space instead, verify both areas are inactive and the
mapping is closed. Remove only the two backing files and installed units.
Clear the directory flag with `sudo chattr -i /w/.swap` before removing the
work file. Remove the empty work directory and the empty `/swap` subvolume,
then run `sudo systemctl daemon-reload`.

### Swappiness for Agent Workloads

Userbox uses 60 as a trial. When Linux needs RAM, swapping rarely touched
pages from idle chats can leave more room for files that active builds
read repeatedly. The setting applies to the whole machine. It does not
select agents by name or set a percentage at which swapping begins.

Edit the `machines` table in the [TypeScript generator](omarchy/swap/swappiness.ts).
The generator matches the Linux hostname. Userbox uses 60. Homebox has
`value: null`, so it keeps its own system setting. Replace `null` with an
integer from 0 through 200 to manage Homebox. An unknown hostname or a null
value produces no configuration. Neither case removes a prior override.

Run these commands on the target machine from the dotfiles checkout.
The first previews the file, the second installs it, and the third checks it.

```sh
bun linux/omarchy/swap/swappiness.ts
bun linux/omarchy/swap/swappiness.ts --run
just health
```

Bun generates the file as your user. The script uses sudo for system
commands only when a change is needed. It writes the comments and value
to `/etc/sysctl.d/zz-userbox-swappiness.conf` on Userbox and applies that
one key immediately. It removes the original `99-userbox-swappiness.conf`
only if the contents still match the shipped version. Omarchy keeps its
own settings file.

On native Linux, `just health` checks the installed file against the
generator, the last explicit setting in `sysctl.d` order, and the running
kernel value. Run `bun linux/omarchy/swap/swappiness.ts --check` for just
this check. Both checks skip unmanaged machines. To test a value until
reboot, run `sudo sysctl -w vm.swappiness=40`. Health reports the difference
until the configured value is restored.

Compare similar builds and chat resumes. Run `vmstat 1` and skip the first
row, which averages activity since boot. Repeated swap reads in column
`si` and writes in column `so` alongside noticeable stalls suggest trying
a lower value. Check `swapon --show` to see which areas hold pages.
Swap usage alone cannot tell you whether the workload is faster.

## Labwc and Ubuntu GNOME

Labwc starts Ghostty and Herdr at login. The launcher under
`ubuntu/autostart/` does the same in userbox's Ubuntu GNOME session. Both
launchers use `~/boku` and `~/.local/bin/herdr`. Apply these
snapshots manually.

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

## Hyprland

Install Ubuntu's Hyprland and Rofi packages. Hyprland adds its own session to
the GDM login screen.

```sh
sudo apt install hyprland rofi
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
mkdir -p "$config_dir/hypr"
ln -s "$PWD/linux/hypr/hyprland.conf" "$config_dir/hypr/hyprland.conf"
```

Choose **Hyprland** in GDM. Ghostty starts with Herdr in `~/boku`. Tap
**Super** to search installed apps. Press **Alt+Tab** and type to find an
open window, or use **Super+Arrow** to focus an adjacent window. Rofi
accepts with **Enter** and dismisses with **Ctrl+G** or **Esc**.
**Super+Q** closes the focused window. Run `hyprctl dispatch exit` to sign out.

Edit [the Hyprland config](hypr/hyprland.conf) to change the bindings.
Ubuntu's Hyprland 0.53 package reads this `.conf` format. Omarchy's newer
Hyprland setup uses Lua.
