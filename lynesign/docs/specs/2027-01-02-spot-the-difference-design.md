# Spot the difference, and a livelier trivia card

Date: 2027-01-02. Status: approved 2027-01-02.

## Why

A question with four answers is read and done in a few seconds. A picture puzzle
keeps a viewer looking, and a cartoon face catches the eye from further away.

## Goals

- A third kind of break: two cartoon pictures, "Spot the 3 differences", then
  the three circled.
- LyneSign draws the puzzles itself, fresh each time.
- The trivia question card gets the same cartoon friend.
- Sponsors get the same banner under a puzzle as under the weather.
- Every card with a banner says "Sponsored By" above it (added 2027-01-02).
- LyneSign's team can switch puzzles off.

## Not in this piece

Uploading picture pairs, viewer play-along (phones, QR codes, scores), puzzles
aimed at states or customers, sound, puzzle statistics.

## Approaches

| Way | For | Against |
| --- | --- | --- |
| **LyneSign draws them (chosen)** | endless, offline, no storage, no picture licenses, the answers are certain | a simple cartoon style |
| Upload picture pairs in Admin | richer art | someone makes every pair and marks the spots |
| AI-generated pictures | varied art | cannot be trusted to differ in exactly three places; costs money |

## On the screen

```
+----------------------------------------------+
|          Spot the 3 differences        (14)  |
|  +------------------+  +------------------+  |
|  |  picture         |  |  picture, with   |  |
|  |                  |  |  3 changes       |  |
|  +------------------+  +------------------+  |
|                 Sponsored By                 |
|  [ sponsor banner                         ]  |
+----------------------------------------------+
```

- The seconds left count down in a corner.
- For the last third, a red circle is drawn around each difference, on the
  right-hand picture.
- A puzzle break lasts at least 20 seconds, or longer if breaks are set longer.
- "Sponsored By" stands between the content and the banner on the weather,
  trivia and puzzle cards. With no sponsor, or a banner that cannot be shown,
  it is not there. Network campaign ads have no label.
- On a portrait screen the pictures are one above the other.

**The question card.** The cartoon cat sits beside the "Trivia" heading,
thinking, and cheers when the answer shows. The question and answers keep their
size.

## Puzzles

- Drawn by the Pi's page as vector shapes. Nothing is sent or stored for them.
- The first version has 3 scenes (park, beach, space) and 4 characters (cat,
  dog, frog, robot), all original. Each scene has at least 8 things that can
  differ: gone, added, another color or another size.
- Each puzzle takes one scene, one character and 3 of the differences whose
  circles do not overlap. The same scene is not used twice in a row.
- A difference is big enough to see across a room: its circle is at least a
  tenth of the picture's height.

## Taking turns

Weather, trivia question and puzzle take turns in that order, skipping any that
has nothing to show. This holds on a screen with nothing else to play too.

## Admin

`/admin/trivia` gets a switch, "Spot the difference", on until switched off.
A screen with trivia switched off gets none.

## How it reaches the Pi

- `TriviaSettings` gets a column `spotDifference`, true by default (one
  migration).
- The trivia plan of the sync gets `spot: true` while puzzles are on. The plan
  is then sent even with no questions, so puzzles do not depend on Open Trivia
  DB.
- A puzzle counts for the sponsor whose banner it showed, as any break does.
- The Pi needs a new release. One on the old release goes on as now.

## Done when

- Every possible difference of every scene is drawn differently on the right
  and has a circle over it (checked by test).
- Puzzles take their turns, offline too, and stop when switched off.
- Both card shapes have been looked at in a browser, and it has run on the Pi
  without stuttering.
