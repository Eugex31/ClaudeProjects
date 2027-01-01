# Campaign frequency and delete

Date: 2027-01-01. Status: approved 2027-01-01.

Changes "When it plays" in the network campaigns design, and adds delete.

## Why

Today all network ads share one slot with the weather, so each campaign added
makes every other one show less often. An advertiser cannot be told how often
their ad will run.

## Goals

- Each campaign has its own "Show every N minutes".
- Adding a campaign does not change the others' setting.
- Weather keeps its own timing and no longer takes turns with ads.

## Not in this piece

A different frequency per customer or screen, time of day, weights, a cap on
plays, cutting content short to fit an ad.

## Behaviour

**The field.** "Show every (minutes)" in the campaign dialog, a whole number from
1 to 240, 10 when the dialog opens. Existing campaigns get 10. The campaign table
shows it.

**When it plays.** After the item on screen finishes, as now. A campaign is due
once its minutes have passed since it last showed. A campaign the screen has just
received is due at the next gap, so a new one appears quickly.

**Weather.** Still uses Admin, Breaks, "Minutes between breaks". "Seconds each
break lasts" still sets how long weather and picture ads stay. Videos still play
up to 60 seconds.

**One per gap.** Only one thing, weather or an ad, goes between two items. If
several are due, the one waiting longest goes first and the rest follow after the
next items. Content is never pushed aside by a run of ads.

**So the number is a target.** With 5 minute videos in the playlist, "every 1
minute" means once after a video at best. With more due than there are gaps, each
runs late. The showings count and CSV report what actually aired.

**Offline.** The setting is stored on the Pi with the ad, and works offline.

## Delete

Owner and Manager get "Delete" on each campaign, with a confirmation.

- The campaign leaves the list and stops on screens, as switching it off does. A
  screen that is offline drops it when it reconnects or after its last day.
- Its ad file is removed from storage. This cannot be undone.
- Its showings are kept for 400 days and stay in the CSV under its name, so a
  deleted campaign can still be reported to the advertiser. Removing the record
  outright would erase them.

## Approaches

1. **Minutes per campaign. Chosen.** Says directly what the advertiser is buying.
2. **A weight per campaign** (this one twice as often as that one). Never pushes
   more into the screen, but how often still depends on how many campaigns run.
3. **A separate ad interval for all campaigns.** Smallest change, but every
   advertiser gets the same frequency.

## Constraints

- Screens need a new player release. Until then they keep today's turn taking,
  so the server keeps sending the old timing as well.
- A showing must still be counted once, and only when it played in full.

## Left to the builder

How the player remembers when each campaign last showed, field layout.

## Proof it works

- Two campaigns, every 10 and every 30 minutes, with short content: over an hour
  the first shows about 6 times and the second about 2.
- Adding a third campaign does not change those counts.
- Weather keeps its own interval, with and without campaigns.
- Several due at once appear one per gap, longest waiting first.
- A screen on the old player still shows ads.
- A deleted campaign is gone from the page and the screens, and its showings are
  still in the CSV.
- Delete needs no new player release.
