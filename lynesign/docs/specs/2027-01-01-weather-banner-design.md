# Weather card redesign and sponsor motion banner

Approved 2027-01-01.

## Screen

- Sky background, "Your Local Forecast" heading, four white day cards (day,
  icon, high in red, low in blue, condition).
- Days start today, or tomorrow once today has no high left.
- The sponsor banner sits under the cards, in a space of 1620 x 300 on a
  1920 x 1080 screen. Fitted inside, never cropped. With no sponsor it is sky.
- No current temperature, hourly row or city name.
- Portrait: cards two by two, banner below.
- Heading, icons and sky are LyneSign's own drawings.

## Admin > Breaks

- The sponsor's "Logo" field becomes "Banner": MP4 or GIF for motion, PNG or
  JPEG for still, 20 MB at most. Pictures 4000 pixels at most on each side.
- Video plays muted and loops for the break.
- Logos already uploaded show as still banners.
- Sponsors take turns, as before.

## How

- The file goes straight to storage from the browser, as a network campaign's
  does, and is judged by its own bytes when the sponsor is saved.
- No database change: `Sponsor.logoId` and `logoKey` now hold the banner, and
  the key's extension says whether it is a video.
- The Pi needs a new release.
