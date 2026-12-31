# Working hours and sleep

Approved by Eugenio on 2026-12-31. Down alerts and the Admin dashboard follow
as their own piece and use these hours.

## Why

An organization is open certain hours. Outside them the Pi and TV should rest,
and a Pi that is off then is not a fault.

## Hours

- A location has hours for each day of the week, Sunday first. A day is closed or
  has an opening and a closing time. A closing time at or before the opening time
  is on the next day; the same time twice is open all day.
- A screen follows its location, or has its own hours, including all day.
- No hours set: the screen runs all day, as before.
- Times are local to the location (its time zone comes from the ZIP code).
- Set by the organization: location hours in the location form, a screen's own on
  the Screens page. The team can also set a screen's own from the Pi's page.

## Sleep

- Outside its hours the Pi stops playing, turns off the HDMI picture and sends the
  TV to standby over HDMI-CEC. At opening it brings both back.
- Not shutdown: a Pi 4 cannot turn itself back on.
- It stays connected, checks in, and can be updated.
- It keeps the hours without internet. When it cannot be sure of the time it
  stays awake.
- Nothing is recorded as played while asleep.
- Found in the first test on a Pi: a TV waking says it is on before it will
  change input, so it is asked for this input for about a minute.
- Added after the first test on a Pi: the Screens and Devices pages show Asleep
  in place of Online, as the Pi reports it. It still counts as online.
- Added while building: a TV that does not answer over HDMI-CEC, or answers and
  will not go to standby, keeps the picture on, showing black. Left without a
  signal it could switch itself off and nothing could wake it.
- A release installed while asleep is proven at opening, when it can be seen.

## Not in this piece

Holiday dates. Browser players (only the Pi sleeps). Alerts and the dashboard.

## To prove on a real Pi and TV

Picture off and on, TV standby and wake, a remote update while asleep.
