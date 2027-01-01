# Trivia breaks

Date: 2027-01-01. Status: approved 2027-01-01.

The third of the four pieces after screen breaks: weather, network campaigns,
**trivia**, local events.

## Why

Viewers stop looking at a screen that only repeats the same content. A question
they want the answer to keeps them looking, and the break it sits on can be
sponsored.

## Goals

- Between a screen's content, show a question with four answers, then the right
  one. It takes turns with the weather.
- Questions arrive by themselves from Open Trivia DB. Nobody has to write them.
- LyneSign's team can see them and switch off any it dislikes.
- Sponsors get the same banner under a question as under the weather.

## Not in this piece

Our own questions (writing, editing or importing them), viewer play-along
(phones, QR codes, scores), questions aimed at states or customers, per-question
statistics, languages other than English, local events.

## What would make it a failure

- A wrong answer shown as right.
- A question or answer that does not fit the screen.
- The same question twice in a row.
- A blank or half-drawn break when there are no questions.
- A screen that depends on Open Trivia DB being up.

## On the screen

```
+----------------------------------------------+
|                   TRIVIA                     |
|     Which planet is closest to the Sun?      |
|       A  Venus            B  Mercury         |
|       C  Mars             D  Earth           |
|          [ sponsor motion banner ]           |
|   Open Trivia Database, CC BY-SA 4.0         |
+----------------------------------------------+
```

- The sky and banner space of the weather card. The banner is where it is there.
- The right answer turns green with a check mark and the others fade. That takes
  the last third of the break: with 15 seconds, 10 to think and 5 to see it.
- A trivia break lasts at least 12 seconds, even if breaks are set shorter.
- A small credit line, which the license requires.
- An upright TV shows the answers one under another.

## When it shows

- Every break interval (3 minutes by default) there is one break, weather and
  trivia in turn.
- A screen with no weather (no ZIP code, outside the US, forecast too old) shows
  trivia at every break. A screen with no questions shows weather at every break.
- Network campaigns keep their own timing, as now.
- Playlist content only, as all breaks. Canvases get none.
- The screen's break switch covers both. Its button becomes "Turn breaks off".

## Sponsors

The same sponsors, dates and states, taking turns across weather and trivia. A
showing on a question counts as a showing on the weather does, in the same total.

## Offline

A screen carries a batch of questions and goes on showing them while the internet
is down, however long. After a restart with no internet there are no breaks
until it reaches LyneSign again, as with weather and campaigns.

## Where the questions come from

- LyneSign's server collects them from Open Trivia DB and keeps them. Screens are
  sent ours and never contact the site, and nothing about a customer is sent to
  it.
- Multiple choice only, easy and medium. A question over 140 characters, or an
  answer over 40, is left out. The text is not changed; the order of the four
  answers is shuffled once.
- The background worker collects once a day until it has what the chosen
  categories offer. One already held is not added again.
- Categories on at first: General Knowledge, Science & Nature, Geography,
  Animals, History, Sports. The others, Politics among them, are off.
- A collected question is on straight away.

## Admin

A **Trivia** page, for Owners and Managers.

- The categories, each ticked or not. Unticking one takes its questions off the
  screens.
- How many questions are on hand and when they were last collected.
- The list, with search: question, right answer, category, and a switch. A
  question switched off stays off. There is no delete, because it would be
  collected again.

## Approaches to where questions come from

1. **Our own list.** Full control of what a customer's screen says, no outside
   service. Someone has to write and refresh it.
2. **Open Trivia DB. Chosen.** Free and nobody has to write questions. Written by
   its users, not reviewed by LyneSign, and it needs a credit on screen.
3. **AI-written.** Endless, but costs per use and can state wrong answers, so each
   would still need review.

## About Open Trivia DB

Read on its site on 2027-01-01.

- License: Creative Commons Attribution-ShareAlike 4.0, which allows commercial
  use with credit.
- 5,299 verified questions in all categories together. The pages do not say
  whether the API serves only verified ones.
- No key. One request per 5 seconds from an address, 50 questions and one
  category per request. A session token avoids repeats and dies after 6 hours
  unused.

## Constraints

- A screen needs the updated player. One on the old player keeps showing weather
  breaks and never shows trivia.
- New tables, so the database is backed up and migrated.
- A screen is sent 100 questions at most, a different mix each day.
- Tests use made-up answers and never call the real service.

## Left to the builder

- Questions travel in the sync answer apart from the weather, and the sponsors
  must reach a screen that has no weather.
- The order questions are shown in, so long as none repeats until all the screen
  holds have been shown.
- Sponsor dates on a screen with no forecast are judged in its location's time
  zone.
