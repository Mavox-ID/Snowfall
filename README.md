<p align="center">
  <img src="assets/icon.png" width="128" height="128" alt="Seasons icon">
</p>

<h1 align="center">Seasons</h1>

<p align="center">Snow, falling leaves, rain and sun rays on your GNOME desktop.</p>

https://github.com/user-attachments/assets/eade4202-9065-4083-9a79-d367af2fc07d

### Warning!
This video shows what is needed for "Snowfall"—though it actually refers to "Seasons" rather than "Snowfall," so the video is a bit outdated. It will be updated soon, but for now, this is what’s available; please download the extension (or clone the repository), install it, and try it out for yourself.

End.

---

Seasons brings the weather to your GNOME desktop and follows the calendar: snow in winter, wind and falling leaves in autumn, rain and petals in spring, sun rays in summer. Snow, leaves and puddles settle on your windows, on your dock and along the bottom edge. Sweep them aside with the cursor, shake a window and watch its pile slide off

Made for GNOME 51 on Wayland. Also declared compatible with GNOME 50

## What it does

❄ Winter: snow falls over the whole desktop, from a light dusting to a heavy storm, or a variable one that swells and eases on its own

* Autumn: leaves tumble down in gusts of wind and gather in piles

* Spring: rain with splashes and ripples, a few petals in the air, puddles that form on the bottom of the screen and dry out later

☀ Summer: warm sun rays and floating glints of light. When the intensity is variable, the rays fade and return like passing clouds

The season is picked from the current date, or you can choose any of them by hand

❄ Piles build up on the bottom of the screen, on the top edges of windows that have room above them, and on your dock or taskbar. They slump to a natural slope and spill over free edges

❄ Drag or shake a window and its pile slides off. Close or minimize it and the pile drops in lumps that burst apart

❄ Move the cursor through a pile and it parts and sprays. Move it through falling snow, leaves or petals and they scatter

❄ A window in front hides the pile of the window behind it, and windows on other workspaces keep their piles until you return

❄ Notifications, menus and the top bar always stay above the effects. Optional melting, wind, particle size, pile height, and a mode where everything falls behind your windows. Effects hide themselves in fullscreen apps

## How to install

```sh
git clone https://github.com/Mavox-ID/Seasons.git
cd Seasons
chmod +x install.sh && ./install.sh
```

The repository still has its old name, Seasons, so the folder is called that too. See "About the old name" below

Done! Now log out and log back in. On Wayland the shell can't pick up a new extension on the fly, so this is needed once. After that, the effects start by themselves every time you log in

To remove it, run `./uninstall.sh`

## Also install in Gnome!

Seasons is available on Gnome Extensions, where you can install it with the click of a button—no need to download anything extra or run any scripts

## Controls

Press Super+Alt+S to turn the effects on or off, and Super+Alt+C to sweep everything away. There is also an icon in the top bar with a quick menu where you can switch the season, and a full settings window.

The `seasons` command works from any terminal:

```sh
seasons season autumn    # auto, winter, autumn, spring or summer
seasons level heavy      # off, light, steady, heavy or variable
seasons off              # and: on, toggle
seasons density 1.5
seasons clear
seasons prefs
seasons help
```

## Dock and taskbar

Seasons finds a bottom dock or panel on its own, for example Dash to Dock or Dash to Panel. Stock GNOME has no bottom dock, so there piles lie on windows and along the bottom of the screen. You can turn dock piles off with `seasons set dock-snow false`. Rain and summer light do not settle on windows or the dock.

## Troubleshooting

If nothing appears, check the shell log:

```sh
journalctl -f -o cat /usr/bin/gnome-shell | grep -i seasons
gnome-extensions info snowfall@mavox-id.github.io
```

If it uses too much CPU, try `seasons set fps 30`, `seasons density 0.6`, or a lighter intensity
If you encounter any issues, you can reach out to me via an Issue

## Credits

The idea comes from Snowhush, a snow app for macOS and Windows. Seasons is an independent implementation for GNOME.

## About the old name

Seasons used to be called Seasons and started as a snow-only extension. A few things keep the old name on purpose, so updates, settings and links keep working:

- the GitHub repository (`Mavox-ID/Seasons`) and the folder you get after `git clone`
- the extension ID `snowfall@mavox-id.github.io`, which is also its folder name in `~/.local/share/gnome-shell/extensions/` and its address on Gnome Extensions
- the settings schema `org.gnome.shell.extensions.snowfall`, so the settings of existing users carry over
- the setting keys `ground-snow`, `window-snow` and `dock-snow`, which now cover leaves too

Everything you see on screen and in the terminal is called Seasons, including the `seasons` command that replaced `snowfall`.
