# Organization dashboard: what is playing

Approved 2027-01-01 from the mockup in chat.

## Intent

The dashboard should lead with the organization's own content on its screens,
not with an audit list. Previews must use as little storage as possible.

## Page

- Buttons: Activity, Add screen, Add location, Invite teammate.
- Four tiles: Screens live (x of y, offline count), Plays today, Locations,
  Storage used. The Team members tile goes, as in the mockup.
- Mosaic: the 5 most played media today, the first one large. Each shows the
  whole ad, uncropped, and under it the name,
  plays, screens, up to 3 location names and "+N". "Live" means a play of it
  ended in the last 5 minutes.
- Pie: today's plays by location, the 4 busiest and "Other".
- Nothing played today: one empty message in place of mosaic and pie.
- Recent activity moves to /dashboard/activity, unchanged.
- The page reloads its data every minute, which is how often screens report
  plays. A preview keeps its address across reloads so it does not restart.

"Today" is the day it is where each screen is; what counts as a play is as in
Analytics. Network campaigns are not the organization's content and stay out.
The mosaic has a Pause button and starts still for reduced motion.

## Storage

- Images: no new files. The existing thumbnail is zoomed gently with CSS.
- Videos: one preview per video, MP4, 3 s, at most 320 px a side, 8 frames a
  second, no sound. Never the original on the dashboard.
- Previews sit under the video's own storage prefix, so removing the video
  removes them. They do not count against the customer's quota.

## How previews are made

The worker's media job makes the preview after the poster, and records it in
`MediaAsset.previewKey`. The migration queues every existing video again. The
worker image installs FFmpeg.

## Approaches

1. Preview clips made once by the worker (chosen): small, real motion, cheap to show.
2. Animated WebP: no video element, but several times larger.
3. Play the originals: no storage, but videos average 1.7 GB.
