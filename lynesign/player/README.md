# LyneSign player

The program that runs on the screen. It pairs with your LyneSign server, keeps the media on
the memory card, plays it full screen and keeps playing when the internet drops.

## Hardware

One build runs on the Raspberry Pi 4 and the Raspberry Pi 5.

- **Recommended:** a Raspberry Pi 5 with the clock battery fitted.
- **Raspberry Pi 4 (for example the Model B):** works with the same build and the same steps.
  It has no clock battery. After a restart with no internet, its clock runs from a time saved
  before the power went off, so it is behind by at least as long as the power was off. Until
  it reaches the internet, clocks on screen are wrong. Play records are timed by the server's
  clock when they are sent, so they come out right, except for records still unsent when the
  player is restarted again: those keep the Pi's own time. A clock add-on fixes both.
- A memory card with the current **Raspberry Pi OS with desktop**, the power supply for your
  model, and Wi-Fi or a network cable.
- **TV cable:** plug it into the micro HDMI port marked **HDMI0**.
- A keyboard and mouse for the first setup and pairing.

## Build

On your computer, in the project folder:

```bash
npm install
npm run player:build
```

This writes `player/dist`, which is all the Pi needs.

## Copy to the Pi

Over the network, with SSH enabled on the Pi (replace `pi` and `raspberrypi.local` with your
user and host name):

```bash
ssh pi@raspberrypi.local "rm -rf lynesign-player"
scp -r player/dist pi@raspberrypi.local:lynesign-player
```

Or copy the `dist` folder with a USB stick and name it `lynesign-player`.

## Install

On the Pi, logged in as the user of the desktop, with internet:

```bash
cd ~/lynesign-player
sudo bash install.sh
sudo reboot
```

The script installs Node.js and Chromium, puts the program in `/opt/lynesign-player`, starts
it as a service, turns on automatic desktop login, turns off screen blanking and opens the
player full screen at login. It needs Node 18.15 or later and stops with a message if the
system cannot provide it.

The browser comes back if it is closed. To get the desktop back, remove the `kiosk.sh` line
from `~/.config/labwc/autostart` and reboot (over SSH if you have no other way in). The
program's log is shown by `journalctl -u lynesign-player`.

## Pair

1. In the dashboard, add a screen and copy its pairing code.
2. On the TV, enter the server address (starting with `http://` or `https://`) and the code,
   then select **Pair**.

Pairing is needed once. It survives reboots, power cuts and updates.

## Startup picture

While the Pi starts, the TV shows `splash/splash.png`: first as the splash screen, then as
the desktop background until the player covers it. To change it, replace that file (16:9,
3840x2160), build and install again.

## Picture size

In a playlist, pictures and videos are adjusted to the TV automatically. Those close to its
shape (from 4:3 to 21:9 on a 16:9 TV) are stretched to cover the whole screen, so nothing is
cut off. Portrait, square and banner shapes are shown whole, with black bars. A canvas keeps
the fit set on each of its frames.

## Weather breaks

Between the items of a playlist the screen can show the local weather, with a sponsor's logo.
The server decides how often and for how long. A break never cuts an item short, and canvases
and empty screens get none.

- Without internet the weather stays until it is 3 hours old, then breaks stop.
- After a restart there are no breaks until the player has reached the server again.
- To switch them off for one screen, use **Screens** in the dashboard.

## Video and time zones

- **Video:** H.264 MP4 at 1080p is the safe choice on both the Pi 4 and the Pi 5. The player
  decodes it with the processor, not the Pi 4's video decoder, whose Linux driver can crash
  ([raspberrypi/linux#7787](https://github.com/raspberrypi/linux/issues/7787)). Try hardware
  decoding again only once that is fixed.
- **Schedules** follow the time zone set on the screen's location in the dashboard
  (**Locations**), which is UTC unless you change it. The Pi's clock zone has no effect on them.
- **Clocks on a canvas** show the time zone set on the clock. With none set, they show the
  time in the Pi's own clock zone.

## Update

Build, copy and install again, then reboot. The pairing, the media and the unsent play
records are in `/var/lib/lynesign-player`, which the script never deletes.

Weather breaks need this once on every Pi installed before them. A screen on the old player
keeps playing its content, with no breaks.

## Test against a computer on your network

The Pi fetches media straight from the storage server, so the address inside the media links
must be one the Pi can reach, not `localhost`. Find your computer's IP address, then start
the server with it.

Windows PowerShell:

```powershell
npm run db:up
npm run storage:up
$env:STORAGE_ENDPOINT="http://<computer-ip>:9000"; npm run dev
```

macOS or Linux:

```bash
npm run db:up
npm run storage:up
STORAGE_ENDPOINT=http://<computer-ip>:9000 npm run dev
```

Allow incoming connections on ports **3000** and **9000** through the computer's firewall. On
the TV, pair with `http://<computer-ip>:3000`.

A TV that pairs and then stays on the idle screen cannot download the media. When
`STORAGE_ENDPOINT` is left at `localhost`, the media links point at the Pi itself, where no
storage server runs. The program's log (`journalctl -u lynesign-player`) shows the reason, for
example `Media <id> from localhost:9000 was not downloaded: no connection (ECONNREFUSED).`
