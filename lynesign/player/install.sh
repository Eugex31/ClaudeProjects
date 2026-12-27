#!/usr/bin/env bash
# Installs or updates the LyneSign player on a Raspberry Pi 4 or 5 running
# Raspberry Pi OS with desktop. From the built folder, in the account that logs
# in to the desktop:
#
#   sudo bash install.sh
#
# Running it again updates the program. The pairing, the media and the unsent
# play records in /var/lib/lynesign-player are never deleted.
set -euo pipefail
umask 022

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR=/opt/lynesign-player
SERVICE_USER=lynesign-player
UNIT=/etc/systemd/system/lynesign-player.service

fail() {
  echo "$1" >&2
  exit 1
}

# fs.statfs, which the player uses to watch the free space, arrived in 18.15.
node_is_new_enough() {
  [ -x /usr/bin/node ] &&
    /usr/bin/node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 18 || (major === 18 && minor >= 15) ? 0 : 1)'
}

# The package and the command are chromium, or chromium-browser on some releases.
has_browser() {
  command -v chromium >/dev/null || command -v chromium-browser >/dev/null
}

# --- Checks, before anything is changed ---------------------------------------

[ "$(id -u)" -eq 0 ] || fail "Run this script with sudo: sudo bash install.sh."

DESKTOP_USER="${SUDO_USER:-root}"
[ "$DESKTOP_USER" != root ] ||
  fail "Run this script with sudo from the account that logs in to the desktop, not as root."
DESKTOP_HOME="$(getent passwd "$DESKTOP_USER" | cut -d: -f6)"
DESKTOP_GROUP="$(id -gn "$DESKTOP_USER")"

[ -f "$SRC/agent.mjs" ] && [ -f "$SRC/page/index.html" ] && [ -f "$SRC/splash/splash.png" ] ||
  fail "The built player is not beside this script. Run npm run player:build and copy the player/dist folder."

command -v raspi-config >/dev/null && command -v labwc >/dev/null ||
  fail "The player needs the current Raspberry Pi OS with desktop."

# --- Packages -----------------------------------------------------------------

# Nothing is fetched when all is here, so an update also works without internet.
if ! node_is_new_enough || ! has_browser || ! command -v curl >/dev/null; then
  apt-get update
  apt-get install -y nodejs curl
  has_browser || apt-get install -y chromium || apt-get install -y chromium-browser
fi
has_browser || fail "Chromium could not be installed."
node_is_new_enough ||
  fail "The player needs Node 18.15 or later, and /usr/bin/node is $(/usr/bin/node --version 2>/dev/null || echo missing)."

# --- The program --------------------------------------------------------------

id "$SERVICE_USER" >/dev/null 2>&1 ||
  useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"

# Copied beside the old files and then moved over them. The old page is removed
# because its files have new names in every build.
install -d -m 755 "$APP_DIR"
rm -rf "$APP_DIR/page.new"
cp -R "$SRC/page" "$APP_DIR/page.new"
cp "$SRC/agent.mjs" "$APP_DIR/agent.mjs.new"
chmod -R a+rX "$APP_DIR"
rm -rf "$APP_DIR/page"
mv "$APP_DIR/page.new" "$APP_DIR/page"
mv "$APP_DIR/agent.mjs.new" "$APP_DIR/agent.mjs"

cat >"$APP_DIR/kiosk.sh" <<'KIOSK'
#!/bin/sh
# Shows the player full screen. The desktop runs this at login.
URL=http://127.0.0.1:8123
# A browser profile used for nothing else. It is removed before every start, so a
# power cut cannot leave a "restore pages" bubble or a locked profile behind.
PROFILE="$HOME/.config/lynesign-kiosk"
BROWSER=$(command -v chromium || command -v chromium-browser)

# The desktop behind the player is seen while it starts. The desktop may still
# be starting itself, so it is asked more than once. It remembers the answer.
(
  for try in 1 2 3; do
    sleep 5
    pcmanfm --set-wallpaper /opt/lynesign-player/splash.png --wallpaper-mode=crop
  done
) >/dev/null 2>&1 &

# labwc sets LABWC_PID. The loop ends with the desktop session that started it.
while [ -z "${LABWC_PID:-}" ] || kill -0 "$LABWC_PID" 2>/dev/null; do
  # A browser opened before the player answers would stay on its error page.
  until curl -fs -o /dev/null --max-time 5 "$URL/state"; do sleep 1; done
  rm -rf "$PROFILE"
  # Video is decoded by the processor. The Pi 4's decoder driver can crash when
  # a video is stopped, and then no video plays until the Pi restarts:
  # https://github.com/raspberrypi/linux/issues/7787
  "$BROWSER" --kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs \
    --disable-accelerated-video-decode \
    --disable-infobars --no-first-run --incognito --password-store=basic \
    --user-data-dir="$PROFILE" "$URL" &
  browser=$!
  # A crashed or hung page leaves the browser running, so it is closed here when
  # the player says the page has gone silent. The first 90 seconds are for the
  # page to load. Seconds are counted here, because the clock of a Pi 4 jumps.
  up=0
  while kill -0 "$browser" 2>/dev/null; do
    sleep 5
    up=$((up + 5))
    # No answer means that the player is down or restarting, not the page.
    [ "$up" -ge 90 ] &&
      [ "$(curl -fs --max-time 5 "$URL/page-alive")" = '{"alive":false}' ] || continue
    kill "$browser" 2>/dev/null
    sleep 10
    kill -9 "$browser" 2>/dev/null
    break
  done
  wait "$browser" 2>/dev/null
  sleep 2
done
KIOSK
chmod 755 "$APP_DIR/kiosk.sh"

# --- The service --------------------------------------------------------------

cat >"$UNIT" <<SERVICE
[Unit]
Description=LyneSign player
After=network.target
# Always started again, however often it has stopped.
StartLimitIntervalSec=0

[Service]
User=$SERVICE_USER
# Creates /var/lib/lynesign-player, which holds the device token, for this user only.
StateDirectory=lynesign-player
StateDirectoryMode=0700
ExecStart=/usr/bin/node $APP_DIR/agent.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICE
systemctl daemon-reload
systemctl enable lynesign-player.service
systemctl restart lynesign-player.service

# A program that cannot start is started again for ever, and nothing else says so.
waited=0
until curl -fs -o /dev/null --max-time 1 http://127.0.0.1:8123/state; do
  [ "$waited" -lt 15 ] ||
    fail "The player did not start. Run journalctl -u lynesign-player to see why."
  sleep 1
  waited=$((waited + 1))
done

# --- The desktop --------------------------------------------------------------

# Log in to the desktop by itself after a power cut, and never blank the screen.
raspi-config nonint do_boot_behaviour B4
raspi-config nonint do_blanking 1

# labwc runs this file at login, after the system's own.
AUTOSTART="$DESKTOP_HOME/.config/labwc/autostart"
LINE="$APP_DIR/kiosk.sh &"
runuser -u "$DESKTOP_USER" -- mkdir -p "$DESKTOP_HOME/.config/labwc"
touch "$AUTOSTART"
# raspi-config leaves the screen blanking line behind when the desktop is not running.
sed -i '/swayidle/d' "$AUTOSTART"
# The empty line first, in case the file does not end with a newline.
grep -qxF "$LINE" "$AUTOSTART" || printf '\n%s\n' "$LINE" >>"$AUTOSTART"
chown "$DESKTOP_USER:$DESKTOP_GROUP" "$AUTOSTART"

# --- The startup picture ------------------------------------------------------

# Shown while the Raspberry Pi starts: as the splash screen, then as the desktop
# background until the player covers it. It comes last, so that a system without
# a splash screen still gets a working player.
install -m 644 "$SRC/splash/splash.png" "$APP_DIR/splash.png"
THEME=/usr/share/plymouth/themes/lynesign
if command -v plymouth-set-default-theme >/dev/null; then
  install -d -m 755 "$THEME"
  install -m 644 "$SRC"/splash/* "$THEME"
  echo "Setting the startup picture. This takes a minute or two."
  raspi-config nonint do_boot_splash 0 &&
    plymouth-set-default-theme --rebuild-initrd lynesign ||
    echo "The startup splash screen could not be set. The player is not affected." >&2
else
  echo "This system has no splash screen, so only the desktop background is set."
fi

sync
echo "The player is installed. Restart the Raspberry Pi to show it on the screen: sudo reboot."
