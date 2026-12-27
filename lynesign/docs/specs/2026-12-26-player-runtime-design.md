# Player runtime (increment 2): design

## Intent

LyneSign can pair a device and tell it what to show, but nothing runs on the screen.
This increment adds that program. In the owner's words: a Raspberry Pi with a memory card
stores the media, connects by Wi-Fi or cable, permanently reports status and what the
screen is playing, keeps playing when the internet drops, and reports back when it returns.

## Goals

- Pair a Pi once, then run unattended across reboots and power cuts.
- Store media on the Pi's card and play from there.
- Update media and content remotely: a change in the dashboard reaches the Pi over the
  network with no visit to the screen.
- Play everything the server sends today: playlists (image, video, web) and canvases
  (image, video, text, clock, web).
- Keep playing with no internet, including after a reboot.
- Show on the Screens page whether each screen is online and what it is playing.
- Record what played, and deliver the records after an outage.

## Non-goals

- Switching schedules or campaigns while offline. The server decides what plays, so an
  offline screen keeps its last content.
- Keyboard-free pairing, remote control of the device, automatic program updates.
- Sound, screen rotation (an operating system setting), devices other than Raspberry Pi.
- Production hosting.

## Anti-goals

- A black screen, an error page or a dialog on a public TV once it has had content.
- Playback restarting on every check-in.
- A canvas renderer on the Pi that drifts from the dashboard preview.

## Approaches

1. **A small program on the Pi, with a full-screen browser showing a page it serves
   (chosen by the owner).** Media are ordinary files on the card. Offline playback and
   reboot work even when the server is plain HTTP on a local network. Cost: software to
   install and update on each Pi.
2. **A browser page only.** Nothing to install, but it needs HTTPS from day one and the
   browser controls, and can clear, the storage.
3. **A native Android app.** Cheaper TV sticks, but a second codebase with the canvas
   rendering written twice.

## The parts

**The Pi program** (in this repository, same language as the server). It starts on boot and
restarts if it stops. It alone talks to the server: pairing, `sync`, `heartbeat`, `events`.
It keeps the device token, the last content, the media files and the unsent records on the
card. It serves the player page to the browser on the same Pi only, and never hands the
token to that page.

**The player page.** Draws whatever the program says to play. Canvases use the same
renderer as the dashboard preview.

**Server and dashboard changes.** Listed below.

## Behaviour

### Setup
- One install script on a fresh Raspberry Pi OS: installs the program and starts Chromium
  full screen on boot, with video autoplay allowed and screen blanking off.
- Unpaired, the TV shows two fields: server address and pairing code (created in the
  dashboard). A wrong code or unreachable server shows a plain message.
- Only a "device token not recognised" answer from the server unpairs the Pi and erases
  its saved content. Network errors never do.
- Updating the program means running the install script again. Pairing and files survive.

### Sync and playback
- Check in every poll interval.
- When content changes, download its media completely, then switch. The old content plays
  until then. Content is compared by its parts, not by the signed links, which change.
- Media files are identified by media asset id. A partly downloaded file is never played.
- Files no longer used are deleted. If the card cannot hold the new content, play it from
  the server's links while online and report the shortage in the check-in.
- Images and web pages show for their duration. Video plays muted, to its end when the
  duration is 0.
- A canvas scales to fit the TV with black bars. Its text and clocks scale with it.
- A file that cannot be played is skipped. With nothing playable, show an idle screen.
- Web pages need the internet and are skipped offline. A site that is down or refuses
  embedding may show the browser's own message inside its area.

### Offline and power cuts
- The last content and its files are on the card and start at boot without a network.
- A power cut during a write must not corrupt the pairing, content or record queue.
- One build supports both the Raspberry Pi 4 and the Raspberry Pi 5.
- A Pi 4 has no battery clock, so after an offline reboot its time is wrong until the
  internet returns. Recommended hardware: a Pi 5 with the clock battery, or a Pi 4 with a
  clock add-on. Without one, clocks on screen are wrong until the time is corrected.
- A play record is timed when it is sent: the server's time, less how long ago on the Pi's
  monotonic clock the item went on screen. A record still unsent when the program restarts
  keeps the Pi's own time.

### Reporting
- Each check-in says what is on screen. The Screens page shows it, labelled as last
  reported when the screen is offline.
- One record per playlist item shown, and per image or video frame shown on a canvas.
  Text, clock and web frames are not recorded.
- Records queue on the card and send in batches of at most 500. Resending is safe.
- Records older than 30 days are dropped.

## Server and dashboard changes

- `sync`: add media asset ids to playlist items, canvas image and video frames, and the
  canvas background.
- `heartbeat`: accept and store what is playing and a low-space flag.
- `events`: accept canvas plays (source `canvas`, with the canvas id), and raise the age
  limit from 7 to 30 days.
- Screens page: show what is playing. Analytics: include and label canvas plays.
- Canvas preview: fix image fit modes (`cover` currently shows as `contain`) while
  extracting the shared renderer. Write renderer tests before moving it.

## Testing

- Unit tests for the Pi program: change detection, downloading, cleanup, record queue,
  behaviour on each kind of server answer.
- End-to-end on a development computer: pair, play, stop the server, restart the program,
  still playing, restore the server, records and status arrive, revoke the token.
- One manual run on a real Pi and TV, including pulling the network cable and the power,
  before the increment is called done.

## Left to the builder

File layout, how the page is bundled, the storage format on the card, the idle screen.
