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
