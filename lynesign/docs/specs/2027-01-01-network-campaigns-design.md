# Network campaigns

Date: 2027-01-01. Status: approved 2027-01-01.

The second of the four pieces listed in the screen breaks design.

## Why

LyneSign owns the Pis on its customers' walls, so it can sell one advertiser,
for example an election campaign, time on many customers' screens at once.

## Goals

- LyneSign's team adds an ad once and runs it on all customers or a chosen list,
  nationally or in chosen states.
- A customer's own content keeps playing. The ad goes between two items.
- An ad never shows after its last day, even on a screen that is offline.
- The team can show the advertiser how often and where it ran.

## Not in this piece

Taking over the whole screen (emergencies), ads on canvas screens or on screens
with nothing to show, time of day targeting, advertisers signing in, billing,
trivia, local events.

## What would make it a failure

- An ad on a customer or state that was not chosen.
- An election ad still showing after its last day.
- A customer's item cut short, or their content restarted.
- A count the advertiser cannot trust.

## Behaviour

**The page.** A new Admin page, "Network campaigns", separate from the
customers' own Campaigns. Owner and Manager can use it, Support cannot.

**A campaign has:**

- a name and the advertiser's name;
- one picture or video, stored by LyneSign, not in any customer's library;
- a first and last day, counted where each screen is;
- who: all customers (including ones who join later) or chosen customers;
- where: everywhere, or chosen states;
- on or off.

**When it plays.** In the same slot as the weather break: after the item that is
playing once the break interval has passed (3 minutes now). Weather and ads take
turns. With one ad running, a screen shows: weather, ad, weather, ad. So the ad
appears every 6 minutes. Two ads share the ad turns. A screen with no weather, or
with weather breaks switched off, gives the slot to ads only.

A picture stays for the break length (15 seconds now). A video plays through, up
to 60 seconds.

**The customer's switch.** The screen's "Breaks" switch becomes "Weather breaks"
and does not stop network campaigns. A customer who must not get them is left out
when the campaign's customers are chosen.

**Stopping.** Switching a campaign off takes it off online screens within about a
minute. An offline screen drops it when it reconnects, or after the last day,
whichever is first. A screen that restarted without internet does not know the
date, so it shows no ads until it reconnects.

**Proof of play.** Each showing is recorded with its screen and local day, kept
400 days. The page shows the total per campaign and exports a CSV: date,
organization, location, screen, plays, seconds. Network ads do not appear in a
customer's Analytics.

**Which screens get it.** Screens playing a playlist, whether it comes from the
screen, a schedule or the customer's campaign. Suspended and expired customers
get nothing, as now.

## Approaches

1. **Copy the ad into each customer's Campaigns.** No player change, but a
   campaign replaces the customer's content, the file is copied per customer and
   counts against their storage, and they could edit or delete it.
2. **Send network ads beside the breaks and let the player slot them in.
   Chosen.** Their content is untouched, one file serves everyone, and the player
   can drop an expired ad by itself.
3. **Take over the screen for set hours.** Right for emergency notices, too
   intrusive for paid ads.

## Constraints

- Screens need one player update, sent from Admin Releases. A screen on the old
  player keeps playing its content and shows no ads.
- The ad is downloaded to the Pi and plays from there.
- The sync reply carries ads in a field of their own, so old players ignore it.

## Left to the builder

Data model, upload limits, page layout, the order of turns after a restart.

## Proof it works

- A campaign for one customer in Texas appears on that customer's Texas screens
  and nowhere else.
- With weather on, a screen alternates weather and ad. With weather breaks off,
  it shows the ad only.
- With the network unplugged the ad keeps playing, and stops after its last day.
- The exported count matches what aired.
