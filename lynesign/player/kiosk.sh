#!/bin/sh
# Shows the player full screen. The desktop runs this at login.
URL=http://127.0.0.1:8123
# A browser profile used for nothing else. It is removed before every start, so a
# power cut cannot leave a "restore pages" bubble or a locked profile behind.
PROFILE="$HOME/.config/lynesign-kiosk"
BROWSER=$(command -v chromium || command -v chromium-browser)

# The TVs on the HDMI ports are told over HDMI-CEC. A port with nothing on it,
# or a Pi without cec-ctl, answers nothing.

# Whether the TV on this adapter says its power is so: on or standby.
tv_says() {
  cec-ctl -d "$1" --to 0 --give-device-power-status 2>/dev/null | grep -q "pwr-state: $2"
}

# Whether any TV says its power is so. With nothing named, whether any can be
# told anything.
tv_answers() {
  for cec in ${CEC:-/dev/cec*}; do
    [ -e "$cec" ] || continue
    cec-ctl -d "$cec" --playback >/dev/null 2>&1
    tv_says "$cec" "$1" && return 0
  done
  return 1
}

# One attempt at putting the TVs to standby. Succeeds when one says it is.
tv_sleep() {
  done_by=1
  for cec in ${CEC:-/dev/cec*}; do
    [ -e "$cec" ] || continue
    cec-ctl -d "$cec" --playback >/dev/null 2>&1
    cec-ctl -d "$cec" --to 0 --standby >/dev/null 2>&1
    tv_says "$cec" standby && done_by=0
  done
  return "$done_by"
}

# One attempt at waking the TVs and asking them to show this input. Succeeds when
# one says it is on and has been asked.
tv_wake() {
  done_by=1
  for cec in ${CEC:-/dev/cec*}; do
    [ -e "$cec" ] || continue
    cec-ctl -d "$cec" --playback >/dev/null 2>&1
    cec-ctl -d "$cec" --to 0 --image-view-on >/dev/null 2>&1
    # Read after the TV is told to wake: in standby it can leave none to give.
    address=$(cec-ctl -d "$cec" 2>/dev/null |
      sed -n 's/.*Physical Address *: *\([0-9a-f.]*\).*/\1/p' | head -n 1)
    case $address in '' | f.f.f.f) continue ;; esac
    cec-ctl -d "$cec" --to 15 --active-source "phys-addr=$address" >/dev/null 2>&1
    tv_says "$cec" on && done_by=0
  done
  return "$done_by"
}

# `told` is what the screen was last told: sleep or wake, `slept` when it was
# asleep before a restart, or nothing while it has never been touched.
power_start() {
  # Kept on the card, so that a restart during the night cannot leave the TV in
  # standby with nothing knowing it.
  ASLEEP=${ASLEEP:-$HOME/.config/lynesign-asleep}
  told=
  [ ! -e "$ASLEEP" ] || told=slept
  # How many more times the TVs are asked, and whether the picture may be off:
  # yes, refused by a TV that will not sleep, or not yet known.
  tries=0
  dark=
}

# Puts the screen to sleep or wakes it, as the player says. A TV is asked until it
# sleeps, or for about a minute to wake, then left alone, so that one switched by
# hand stays as it is.
follow_power() {
  case "$(curl -fs --max-time 5 "$URL/power")" in
    '{"power":"sleep"}') want=sleep ;;
    '{"power":"wake"}') want=wake ;;
    # No hours, or the time is not known: only a screen put to sleep is woken.
    '{"power":"on"}') [ -n "$told" ] || return 0; want=wake ;;
    *) return 0 ;;
  esac
  if [ "$want" != "$told" ]; then
    told=$want
    tries=12
    dark=
  fi
  if [ "$want" = sleep ]; then
    [ "$dark" != refused ] || return 0
    if [ -z "$dark" ]; then
      [ "$tries" -gt 0 ] || return 0
      # Only a TV that answers can be woken again. Without that its picture stays,
      # which is black: a TV left without a signal can switch itself off for good.
      # The note of it must be there first. touch, not a redirection, which would
      # end this script on a full card.
      tv_answers "" && touch "$ASLEEP" 2>/dev/null || { tries=$((tries - 1)); return 0; }
      dark=yes
    fi
    # Each time: a TV that drops its connection brings the picture back.
    wlopm --off '*'
  fi
  [ "$tries" -gt 0 ] || return 0
  tries=$((tries - 1))
  [ "$want" != wake ] || wlopm --on '*'
  if "tv_$want"; then
    if [ "$want" = wake ]; then
      # A TV says it is on before it has finished starting, and drops the request
      # for this input until then. So it is asked for the whole of the minute.
      rm -f "$ASLEEP"
    else
      tries=0
    fi
  elif [ "$want" = sleep ] && [ "$tries" -eq 0 ] && tv_answers on; then
    # One that answers and will not sleep may not wake when told either.
    wlopm --on '*'
    rm -f "$ASLEEP"
    dark=refused
  fi
}
power_start

# The desktop behind the player is seen while it starts. The desktop may still
# be starting itself, so it is asked more than once. It remembers the answer.
(
  for try in 1 2 3; do
    sleep 5
    pcmanfm --set-wallpaper /opt/lynesign-player/current/splash.png --wallpaper-mode=crop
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
    --disable-background-timer-throttling --disable-renderer-backgrounding \
    --disable-backgrounding-occluded-windows \
    --user-data-dir="$PROFILE" "$URL" &
  browser=$!
  # A crashed or hung page leaves the browser running, so it is closed here when
  # the player says the page has gone silent. The first 90 seconds are for the
  # page to load. Seconds are counted here, because the clock of a Pi 4 jumps.
  up=0
  while kill -0 "$browser" 2>/dev/null; do
    sleep 5
    follow_power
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
