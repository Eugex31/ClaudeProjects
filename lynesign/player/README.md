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
- A memory card with the current **Raspberry Pi OS with desktop**, **64-bit**, the power supply
  for your model, and Wi-Fi or a network cable. On the 32-bit system no security updates
  install, and nothing says so.
- **TV cable:** plug it into the micro HDMI port marked **HDMI0**.
- A keyboard and mouse for the first setup and pairing.

## Build

On your computer, in the project folder:

```bash
npm install
npm run player:build
```

This writes `player/dist`, which is all the Pi needs. Before building, set `LYNESIGN_SERVER_URL`
in the project's `.env` (or in the shell) to the address of the LyneSign server. The platform
will be hosted at `https://app.lynesign.com`; it is not hosted there yet. The Pi's setup screen
then has the address filled in, and `install.sh` needs it to use a license code on a Pi that was
never paired.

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

The script installs Node.js, Chromium and Raspberry Pi Connect, puts the program in
`/opt/lynesign-player`, starts it as a service, turns on automatic desktop login, turns off
screen blanking and opens the player full screen at login. It needs Node 18.15 or later and
stops with a message if the system cannot provide it.

```bash
sudo bash install.sh [CODE] [--ship]
```

- `CODE` is a license code from LyneSign (`XXXX-XXXX-XXXX`). It enrolls the Pi, which keeps the
  screen it is already paired with. The Pi uses the address it is paired with, or else the one
  the player was built with, and it must be `https` or on a local network.
- `--ship` turns SSH off, after everything else has succeeded. Unless `rpi-connect status` says
  `Signed in: yes`, the script leaves SSH on and stops with a message.

It also sets up updates of the system:

- Debian security updates install by themselves, with a restart at 03:00 when one needs it.
- Chromium updates at about 04:30, and the browser reopens if it was replaced.
- Kernel and firmware updates are left alone, because they cannot be rolled back. Try them on a
  test Pi first, then install them over Raspberry Pi Connect with
  `sudo apt update && sudo apt full-upgrade`.

The browser comes back if it is closed. To get the desktop back, remove the `kiosk.sh` line
from `~/.config/labwc/autostart` and reboot (over SSH or Raspberry Pi Connect if you have no
other way in). The program's log is shown by `journalctl -u lynesign-player`.

## Pair

This is for a Pi that is not enrolled with a license code. An enrolled Pi refuses screen codes.

1. In the dashboard, add a screen and copy its pairing code.
2. On the TV, enter the server address (starting with `http://` or `https://`) and the code,
   then select **Pair**.

Pairing is needed once. It survives reboots, power cuts and updates.

## Prepare a Pi to ship

Once for the team: sign up for Raspberry Pi Connect for Organisations and add billing.

For each Pi, at the bench, with a TV and a keyboard:

1. Write the card with the 64-bit Raspberry Pi OS with desktop, with SSH turned on, and connect
   the Pi to the internet.
2. Set the Wi-Fi country to the one the Pi will be used in. The radio stays blocked without it.

   ```bash
   sudo raspi-config nonint do_wifi_country US
   ```

3. Build, copy and install the player (`sudo bash install.sh`), as above, built with
   `LYNESIGN_SERVER_URL="https://app.lynesign.com"` (where the platform will be hosted; it is not
   hosted there yet).
4. Give the Pi its own password with `passwd`, and keep it with the serial number where the team
   keeps passwords. The serial number is shown by `cat /proc/device-tree/serial-number; echo`.
5. In the organisation on <https://connect.raspberrypi.com>, open **Provisioning**, and under
   **Auth keys** select **New**. Enter a description and an expiry, and under **Device settings**
   enter the serial number as the **Name**. Select **Create Auth key** and copy the key, which is
   shown only once. It links one Pi. On the Pi, as the desktop user and without `sudo`:

   ```bash
   rpi-connect on
   loginctl enable-linger
   rpi-connect signin --auth-key=rpoak_...
   ```

   Check in Connect that the Pi is listed under its serial number and that a remote shell opens.
   After the next step it is the only way in. In that shell, check two things:

   ```bash
   apt-cache policy chromium
   timedatectl list-timezones | grep -x "America/Chicago"
   ```

   The first shows where the browser comes from. If it names a Debian `-security` source for
   Chromium, the security updates can replace the browser in the daytime. For the second, use the
   time zone of the location the Pi is going to: the name must be printed back, or the Pi cannot
   be set to it.
6. In Admin, under **Devices**, select **New license code** with no screen. Turn SSH off and
   enroll the Pi with that code (the bench enrollment, removed again in step 8):

   ```bash
   sudo bash install.sh XXXX-XXXX-XXXX --ship
   sudo reboot
   ```

   The TV shows **Waiting to be set up** and the Pi is listed under **Devices**.
7. Test one update with the TV unplugged, because a TV that is off at night must not undo a
   release. Publish a new release (below), pull the HDMI cable out of the Pi, open the Pi in
   Admin and send it the release with **Install now**. After 15 minutes its page must show the
   new version and no **Update failed**. Plug the TV in again: the waiting screen returns, and 15
   minutes later the version is still the new one. Do not ship a Pi that fails this.
8. Remove the bench enrollment, so that the license code is typed on site. Do this only after
   step 7 has passed, because a release still on trial would be undone. The TV must show
   **Waiting to be set up**. If it plays something, open the Pi in Admin, select **Unassign** and
   wait for that screen. Then, over Raspberry Pi Connect:

   ```bash
   sudo rm -f /var/lib/lynesign-player/identity.json /var/lib/lynesign-player/settings.json &&
     sudo systemctl restart lynesign-player
   ```

   `settings.json` keeps the last server address, which wins over the one built in: a Pi already
   paired to another address keeps that address until the file is removed.

   The TV now asks for a code, with the server address filled in. If the address is empty, the
   release from step 7 was built without `LYNESIGN_SERVER_URL`: do not ship the Pi until a
   release built with it has passed steps 6 and 7. In Admin the Pi stays listed, with its tag and
   history, and shows as offline until a code is entered on site.
9. Delete the bench Wi-Fi profile, so that its password does not leave on the card, and shut the
   Pi down. `nmcli connection show` lists the profiles by name. Deleting the one in use ends the
   Connect session, so do both in one command that runs without it:

   ```bash
   sudo systemd-run sh -c 'nmcli connection delete "BENCH-NETWORK" && shutdown -h now'
   ```

   If the Pi stays on, the profile was not deleted. With no Wi-Fi profile, `sudo shutdown -h now`
   is enough.
10. Pack it with a keyboard.

To ship a Pi already enrolled instead, so that no code is typed on site, leave out step 8.

## Set up on site

1. Plug the TV into **HDMI0**, then the keyboard, the network cable if there is one, and the
   power.
2. With no cable, pick the Wi-Fi network from the list, press Enter, type its password and select
   **Connect**.
3. Type the license code and select **Pair**. The server address above it is already filled in.
   The team creates the code in Admin (**New license code**) and gives it to whoever sets the Pi
   up. Do not use a screen pairing code, which leaves the Pi outside LyneSign's management. A Pi
   that was shipped already enrolled needs no code and shows **Waiting to be set up**.

   To mend a Pi paired with a screen code, run this over Raspberry Pi Connect:

   ```bash
   cd ~/lynesign-player && sudo bash install.sh XXXX-XXXX-XXXX
   ```

   It also installs the build in that folder. If the Pi has taken releases since the bench, that
   build is old: put a current one there first, as under **Change a shipped Pi's helper or
   settings**, and add the code after `install.sh` there.
4. In Admin, LyneSign gives the Pi a customer, a location and a screen, unless the license code
   was made for one. The location's time zone must be set first, to a name such as
   `America/Chicago`. The Pi starts playing within a minute or so.

If the Wi-Fi changes later, plug the keyboard in again and press a key while the Pi is offline:
the Wi-Fi form opens over what is playing. Escape closes it, and so do 2 minutes with nobody
typing.

## Publish a release

A release is how enrolled Pis get a new player. On the computer that holds the signing key:

```bash
npm run player:release
```

Build releases with `LYNESIGN_SERVER_URL="https://app.lynesign.com"` set, where the platform
will be hosted (it is not hosted there yet).

This builds the player and writes a signed `player/release/<version>.lsrelease`. In Admin, under
**Releases**, an Owner uploads it and sends it to a few Pis, checks their version under
**Devices**, then sends it to all. A Pi installs it between 2 and 4 in the morning where its
screen is, or at once when it has no screen. **Install now** does the same for a Pi that checks
in within 15 minutes; after that the release waits for the night. A version that has not shown
its page and checked in within 10 minutes of reaching LyneSign is undone, and Admin shows the
update as failed.

The server checks an upload against `player/release-key.pub`, or against
`LYNESIGN_RELEASE_PUBLIC_KEY` (the PEM text) when that is set.

A release holds the player program, its page, the browser start script and the desktop
background. It does not hold the root helper, the system settings or the startup splash screen,
which only `install.sh` changes (for a shipped Pi, see **Change a shipped Pi's helper or
settings**).

## The signing key

The private key is `~/.lynesign/release-key.pem` on the team's computer, or the file named by
`LYNESIGN_RELEASE_KEY`. `npm run release:keys` made it, once. **Keep a copy of it somewhere safe,
away from that computer.** It never goes to the server or the repository.

If it is lost, no release can be signed that the Pis already out there will accept: each one needs
a new public key put on it by hand, over Raspberry Pi Connect. Anyone else who has it can sign
software those Pis will accept.

## Startup picture

While the Pi starts, the TV shows `splash/splash.png`: first as the splash screen, then as
the desktop background until the player covers it. To change it, replace that file (16:9,
3840x2160), build and install again.

## Picture size

In a playlist, pictures and videos are adjusted to the TV automatically. Those close to its
shape (from 4:3 to 21:9 on a 16:9 TV) are stretched to cover the whole screen, so nothing is
cut off. Portrait, square and banner shapes are shown whole, with black bars. A canvas keeps
the fit set on each of its frames.

## Breaks

Between the items of a playlist the screen can show the local weather for four days, with a
sponsor's banner below: a picture, a GIF or a muted video. For video use H.264 MP4.
The server decides how often and for how long. A break never cuts an item short, and canvases
get none. A screen with nothing to play shows the breaks one after another.

Breaks also ask trivia questions and set spot-the-difference puzzles, taking turns with the
weather. A screen with no weather for its location gets the other two at every break. Where there
is a sponsor, the banner says "Sponsored By" above it.

- Without internet the weather stays until it is 3 hours old. Trivia and puzzles go on.
- After a restart there are no breaks until the player has reached the server again.
- To switch the weather or trivia off for one screen, open it under **Screens** in the dashboard.

## Video and time zones

- **Video:** H.264 MP4 at 1080p is the safe choice on both the Pi 4 and the Pi 5. The player
  decodes it with the processor, not the Pi 4's video decoder, whose Linux driver can crash
  ([raspberrypi/linux#7787](https://github.com/raspberrypi/linux/issues/7787)). Try hardware
  decoding again only once that is fixed.
- **Schedules** follow the time zone set on the screen's location in the dashboard
  (**Locations**), which is UTC unless you change it. The Pi's clock zone has no effect on them.
- **Clocks on a canvas** show the time zone set on the clock. With none set, they show the
  time in the Pi's own clock zone.

## Update by hand

An enrolled Pi gets new versions as releases (see **Publish a release**). To update one by hand,
build, copy and install again, then reboot. This installs the version in the copied folder, even
when the Pi runs a newer release. The pairing, the media and the unsent play records are in
`/var/lib/lynesign-player`, which the script never deletes.

Weather breaks need this once on every Pi installed before them. A screen on the old player
keeps playing its content, with no breaks.

## Change a shipped Pi's helper or settings

A shipped Pi has SSH off and nobody to plug in a USB stick, so a new `install.sh` reaches it
over Raspberry Pi Connect.

1. On your computer, with `LYNESIGN_SERVER_URL` set as for a release, build and archive the
   player:

   ```bash
   npm run player:build
   tar -czf lynesign-player.tar.gz -C player/dist .
   ```

2. Put `lynesign-player.tar.gz` at a temporary `https` download link that only the team can
   write to. What is in it runs as root on the Pi.
3. In Connect, open a remote shell on the Pi and run, with your link:

   ```bash
   cd ~ && rm -rf lynesign-player && mkdir lynesign-player &&
     curl -fsSL -o lynesign-player.tar.gz "https://your-temporary-link" &&
     tar -xzf lynesign-player.tar.gz -C lynesign-player &&
     cd lynesign-player && sudo bash install.sh && sudo reboot
   ```

4. Remove the download link.

This installs that build over any newer release the Pi runs, so build from the latest released
code or newer. Run it without `--ship`, so that SSH stays off, and with no license code, unless
the Pi was paired with a screen code (see **Set up on site**): an enrolled Pi stays enrolled.
The startup splash screen is rebuilt only when the files in `player/splash` have changed. A power
cut during that rebuild can stop a Pi from starting, so think twice before changing them for Pis
that are already out.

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
