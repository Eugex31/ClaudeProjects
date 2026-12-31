#!/usr/bin/env bash
# Installs or updates the LyneSign player on a Raspberry Pi 4 or 5 running
# Raspberry Pi OS with desktop. From the built folder, in the account that logs
# in to the desktop:
#
#   sudo bash install.sh [CODE] [--ship]
#
# CODE is a license code from LyneSign, which enrols the Pi with it. --ship turns
# SSH off, as the very last thing, for a Pi that is leaving the bench.
#
# Running it again updates the program. The pairing, the media and the unsent
# play records in /var/lib/lynesign-player are never deleted.
#
# Each version of the program has a folder in /opt/lynesign-player/releases, and
# the link "current" names the one that runs. The root helper beside it installs
# later releases, and returns to the version before when one does not work.
set -euo pipefail
umask 022

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR=/opt/lynesign-player
STATE_DIR=/var/lib/lynesign-player-helper
SERVICE_USER=lynesign-player
UNITS=/etc/systemd/system
APT_DIR=/etc/apt/apt.conf.d
PLAYER_URL=http://127.0.0.1:8123
USAGE="Usage: sudo bash install.sh [CODE] [--ship]"

fail() {
  echo "$1" >&2
  exit 1
}

# fs.statfs, which the player uses to watch the free space, arrived in 18.15.
node_is_new_enough() {
  [ -x /usr/bin/node ] &&
    /usr/bin/node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 18 || (major === 18 && minor >= 15) ? 0 : 1)'
}

# Moves a new file into place, so that a power cut leaves the old or the new one.
put() {
  sync "$1.new"
  mv -T "$1.new" "$1"
}

# The package and the command are chromium, or chromium-browser on some releases.
has_browser() {
  command -v chromium >/dev/null || command -v chromium-browser >/dev/null
}

# Reads the license code and --ship, in either order. A code is 12 characters of
# the license alphabet, so a screen's pairing code, which is shorter, is refused.
parse_arguments() {
  CODE=""
  SHIP=0
  local argument code
  for argument in "$@"; do
    case "$argument" in
      --ship) SHIP=1 ;;
      -*) fail "$USAGE" ;;
      *)
        [ -z "$CODE" ] || fail "$USAGE"
        code="$(printf '%s' "$argument" | tr -d ' -' | tr '[:lower:]' '[:upper:]')"
        [[ "$code" =~ ^[A-HJ-NP-Z2-9]{12}$ ]] ||
          fail "That is not a license code. It has 12 characters, as XXXX-XXXX-XXXX."
        CODE="$code"
        ;;
    esac
  done
}

# Debian's security updates and Chromium install by themselves. The kernel and
# the firmware are left alone: they cannot be rolled back, so they are updated by
# hand, after trying them on a test Pi.
setup_updates() {
  local browser=chromium-browser
  dpkg-query -W -f='${Status}' chromium 2>/dev/null | grep -q 'ok installed' && browser=chromium

  cat >"$APT_DIR/52lynesign-upgrades.new" <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
// Only Debian's security updates, in place of what the system's own file lists.
#clear Unattended-Upgrade::Origins-Pattern;
#clear Unattended-Upgrade::Allowed-Origins;
Unattended-Upgrade::Origins-Pattern {
  "origin=Debian,codename=${distro_codename},label=Debian-Security";
  "origin=Debian,codename=${distro_codename}-security,label=Debian-Security";
};
Unattended-Upgrade::Package-Blacklist {
  "linux-";
  "firmware-";
  "raspi-firmware";
  "raspberrypi-bootloader";
  "raspberrypi-kernel";
  "rpi-eeprom";
};
// Restarts only when an update needs it, at night where the Pi's screen is.
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:00";
APT
  put "$APT_DIR/52lynesign-upgrades"

  cat >"$APP_DIR/chromium-update.sh.new" <<'UPDATE'
#!/bin/sh
# Chromium comes from the Raspberry Pi archive, which the security updates do not
# cover. A browser that was replaced is closed, and the kiosk script opens the
# new one. $1 is the name of its package.
set -e
export DEBIAN_FRONTEND=noninteractive
# Finishes what a power cut left half done, without which apt installs nothing.
# It does not wait for a lock as apt-get does, so a failure does not stop here.
dpkg --force-confold --configure -a || true
before="$(dpkg-query -W -f='${Version}' "$1")"
apt-get -o DPkg::Lock::Timeout=600 update
# With nobody to ask, no package is taken off the card to make room for another.
apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confold \
  install -y --no-remove --only-upgrade "$1"
if [ "$(dpkg-query -W -f='${Version}' "$1")" != "$before" ]; then
  pkill -f 'user-data-dir=.*lynesign-kiosk' || true
fi
UPDATE
  put "$APP_DIR/chromium-update.sh"

  cat >"$UNITS/lynesign-chromium.service.new" <<SERVICE
[Unit]
Description=Updates Chromium for the LyneSign player
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/sh $APP_DIR/chromium-update.sh $browser
SERVICE
  put "$UNITS/lynesign-chromium.service"

  # After the hours in which releases install. A night that is missed is not made
  # up for in the day.
  cat >"$UNITS/lynesign-chromium.timer.new" <<SERVICE
[Unit]
Description=Updates Chromium at night

[Timer]
OnCalendar=*-*-* 04:30
RandomizedDelaySec=15min

[Install]
WantedBy=timers.target
SERVICE
  put "$UNITS/lynesign-chromium.timer"

  systemctl daemon-reload
  systemctl enable lynesign-chromium.timer
  systemctl restart lynesign-chromium.timer
}

# Hands the code to the player, as typing it on the TV does. The server address
# is left to the player: the one it is paired with, or else the one it was built
# with.
send_code() {
  local answer
  local rest="The rest is installed and SSH was not changed. Run the script again with the code."
  answer="$(curl -sS --noproxy '*' --max-time 90 -w '\n%{http_code}' \
    -H 'content-type: application/json' -H 'x-lynesign-player: 1' \
    -d "{\"serverUrl\":\"\",\"pairingCode\":\"$CODE\"}" "$PLAYER_URL/pair")" ||
    fail "The license code could not be sent: the player did not answer. $rest"
  [ "${answer##*$'\n'}" = 200 ] ||
    fail "The license code was not accepted. $(printf '%s' "$answer" | sed -n 's/.*"error":"\([^"]*\)".*/\1/p') $rest"
  echo "The license code was accepted."
}

# The startup splash screen is part of the initrd. That is rebuilt only when the
# theme changed or the last rebuild did not finish, because a power cut during a
# rebuild can leave a Pi that does not start.
setup_splash() {
  local built="$STATE_DIR/splash.sha256" sum
  sum="$(cd "$SRC/splash" && sha256sum -- *)"
  if [ "$(cat "$built" 2>/dev/null)" = "$sum" ] && [ "$(plymouth-set-default-theme)" = lynesign ]; then
    return 0
  fi
  rm -f "$built"
  install -d -m 755 "$THEME"
  install -m 644 "$SRC"/splash/* "$THEME"
  echo "Setting the startup picture. This takes a minute or two."
  if raspi-config nonint do_boot_splash 0 &&
    plymouth-set-default-theme --rebuild-initrd lynesign; then
    echo "$sum" >"$built.new"
    put "$built"
  else
    echo "The startup splash screen could not be set. The player is not affected." >&2
  fi
}

# A shipped Pi is reached with Raspberry Pi Connect alone, so SSH stays on unless
# Connect, which belongs to the desktop user, says that it is signed in.
turn_ssh_off() {
  local status
  status="$(runuser -u "$DESKTOP_USER" -- env "XDG_RUNTIME_DIR=/run/user/$(id -u "$DESKTOP_USER")" \
    rpi-connect status 2>&1)" || true
  grep -qx 'Signed in: yes' <<<"$status" ||
    fail "SSH was not turned off: Raspberry Pi Connect does not say that it is signed in. It said: $status
The rest is installed. Sign in to Connect, then run: sudo bash install.sh --ship"
  raspi-config nonint do_ssh 1
  ! systemctl is-active --quiet ssh.service ssh.socket ||
    fail "SSH is still on. Turn it off in Raspberry Pi Configuration before this Pi is shipped."
}

# --- Checks, before anything is changed ---------------------------------------

parse_arguments "$@"

[ "$(id -u)" -eq 0 ] || fail "Run this script with sudo: sudo bash install.sh."

DESKTOP_USER="${SUDO_USER:-root}"
[ "$DESKTOP_USER" != root ] ||
  fail "Run this script with sudo from the account that logs in to the desktop, not as root."
DESKTOP_HOME="$(getent passwd "$DESKTOP_USER" | cut -d: -f6)"
DESKTOP_GROUP="$(id -gn "$DESKTOP_USER")"

for file in version agent.mjs helper.mjs release-key.pub kiosk.sh page/index.html splash/splash.png; do
  [ -f "$SRC/$file" ] ||
    fail "The built player is not beside this script. Run npm run player:build and copy the player/dist folder."
done
VERSION="$(cat "$SRC/version")"
[[ "$VERSION" =~ ^[0-9]{8}\.[0-9]{4}$ ]] || fail "The built player has no proper version."

command -v raspi-config >/dev/null && command -v labwc >/dev/null ||
  fail "The player needs the current Raspberry Pi OS with desktop."

# --- Packages -----------------------------------------------------------------

export DEBIAN_FRONTEND=noninteractive
# Nothing is fetched when all is here, so an update also works without internet.
if ! node_is_new_enough || ! has_browser || ! command -v curl >/dev/null ||
  ! command -v unattended-upgrade >/dev/null || ! command -v rpi-connect >/dev/null ||
  ! command -v wlopm >/dev/null || ! command -v cec-ctl >/dev/null; then
  apt-get update
  # wlopm turns the picture off and on, and v4l-utils the TV.
  apt-get install -y nodejs curl unattended-upgrades rpi-connect wlopm v4l-utils
  has_browser || apt-get install -y chromium || apt-get install -y chromium-browser
fi
has_browser || fail "Chromium could not be installed."
node_is_new_enough ||
  fail "The player needs Node 18.15 or later, and /usr/bin/node is $(/usr/bin/node --version 2>/dev/null || echo missing)."

# --- The program --------------------------------------------------------------

id "$SERVICE_USER" >/dev/null 2>&1 ||
  useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"

# The helper is not to change the program while this script does.
systemctl stop lynesign-helper.path lynesign-helper.service lynesign-trial.service 2>/dev/null || true

install -d -m 755 "$APP_DIR" "$APP_DIR/releases" "$STATE_DIR"

# The folder of a version appears only when it is whole. The one that runs is
# never written over.
RELEASE="$APP_DIR/releases/$VERSION"
BEFORE="$(readlink "$APP_DIR/current" || true)"
BEFORE="${BEFORE##*/}"
if [ "$BEFORE" != "$VERSION" ]; then
  rm -rf "$RELEASE" "$RELEASE.new"
  install -d -m 755 "$RELEASE.new"
  cp -R "$SRC/page" "$RELEASE.new/page"
  cp "$SRC/agent.mjs" "$SRC/kiosk.sh" "$SRC/splash/splash.png" "$RELEASE.new/"
  chmod -R u=rwX,go=rX "$RELEASE.new"
  sync
  mv -T "$RELEASE.new" "$RELEASE"
fi

# A version installed by hand is not on trial, nor given up.
rm -f "$STATE_DIR/trial.json"
if grep -qsF "\"$VERSION\"" "$STATE_DIR/failed.json"; then
  rm -f "$STATE_DIR/failed.json"
fi

ln -sfn "releases/$VERSION" "$APP_DIR/current.new"
mv -T "$APP_DIR/current.new" "$APP_DIR/current"
sync

for old in "$APP_DIR"/releases/*; do
  case "${old##*/}" in
    "$VERSION" | "$BEFORE") ;;
    *) rm -rf "$old" ;;
  esac
done

install -m 644 "$SRC/helper.mjs" "$APP_DIR/helper.mjs.new"
put "$APP_DIR/helper.mjs"
install -m 644 "$SRC/release-key.pub" "$APP_DIR/release-key.pub.new"
put "$APP_DIR/release-key.pub"

# The desktop runs this one, and each version brings its own.
cat >"$APP_DIR/kiosk.sh.new" <<KIOSK
#!/bin/sh
exec /bin/sh $APP_DIR/current/kiosk.sh
KIOSK
chmod 755 "$APP_DIR/kiosk.sh.new"
put "$APP_DIR/kiosk.sh"

# --- The services -------------------------------------------------------------

cat >"$UNITS/lynesign-player.service.new" <<SERVICE
[Unit]
Description=LyneSign player
After=network.target
# Always started again, however often it has stopped.
StartLimitIntervalSec=0

[Service]
User=$SERVICE_USER
# vcgencmd, which tells of low power and overheating, needs this group.
SupplementaryGroups=video
# Creates /var/lib/lynesign-player, which holds the device token, for this user only.
StateDirectory=lynesign-player
StateDirectoryMode=0700
ExecStart=/usr/bin/node $APP_DIR/current/agent.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICE
put "$UNITS/lynesign-player.service"

cat >"$UNITS/lynesign-helper.path.new" <<SERVICE
[Unit]
Description=Watches for what the LyneSign player asks of its root helper

[Path]
# Only whole requests: one still being written ends in .tmp.
PathExistsGlob=/var/lib/lynesign-player/requests/*.json

[Install]
WantedBy=multi-user.target
SERVICE
put "$UNITS/lynesign-helper.path"

cat >"$UNITS/lynesign-helper.service.new" <<SERVICE
[Unit]
Description=LyneSign helper: install a release, set the time zone, join Wi-Fi, restart
StartLimitIntervalSec=0

[Service]
Type=oneshot
UMask=0022
ExecStart=/usr/bin/node $APP_DIR/helper.mjs requests
# Should a request ever stay behind, it is not tried again at once.
ExecStopPost=/bin/sleep 2
TimeoutStartSec=5min
SERVICE
put "$UNITS/lynesign-helper.service"

cat >"$UNITS/lynesign-trial.service.new" <<SERVICE
[Unit]
Description=Returns the LyneSign player to its last version when a new one does not work
StartLimitIntervalSec=0

[Service]
UMask=0022
ExecStart=/usr/bin/node $APP_DIR/helper.mjs trial
Restart=on-failure
RestartSec=30

[Install]
WantedBy=multi-user.target
SERVICE
put "$UNITS/lynesign-trial.service"

systemctl daemon-reload
systemctl enable lynesign-player.service lynesign-helper.path lynesign-trial.service
systemctl restart lynesign-player.service

# A program that cannot start is started again for ever, and nothing else says so.
waited=0
until curl -fs --noproxy '*' -o /dev/null --max-time 1 "$PLAYER_URL/state"; do
  [ "$waited" -lt 15 ] ||
    fail "The player did not start. Run journalctl -u lynesign-player to see why."
  sleep 1
  waited=$((waited + 1))
done
systemctl restart lynesign-helper.path

# Earlier installs kept the program here. It goes once the new one runs, and the
# services that start the new one are on the card.
sync
rm -rf "$APP_DIR/agent.mjs" "$APP_DIR/page" "$APP_DIR/splash.png"

# --- Updates by themselves ----------------------------------------------------

setup_updates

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
THEME=/usr/share/plymouth/themes/lynesign
if command -v plymouth-set-default-theme >/dev/null; then
  setup_splash
else
  echo "This system has no splash screen, so only the desktop background is set."
fi

sync

# --- Shipping -----------------------------------------------------------------

[ -z "$CODE" ] || send_code

# Last of all, so that a run which fails earlier leaves SSH as it was.
if [ "$SHIP" -eq 1 ]; then
  turn_ssh_off
  sync
  echo "SSH is off."
fi
echo "The player is installed. Restart the Raspberry Pi to show it on the screen: sudo reboot."
