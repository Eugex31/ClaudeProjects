# Screen breaks and sponsored weather

Date: 2026-12-28. Status: approved 2026-12-28, for US screens.

This is the first of four pieces. The others, in order, each get their own design:
network-wide (national and regional) campaigns, trivia, local events.

## Why

Viewers stop looking at a screen that only repeats the same content. Short breaks
with something useful to them, starting with their local weather, keep them
looking. A sponsor's logo on the break earns LyneSign money.

## Goals

- Between a screen's content, show a full-screen break. The first kind is the
  weather for that screen's location, with a sponsor's logo.
- LyneSign's team manages sponsors and how often breaks happen.
- A customer can switch breaks off for any of their screens.
- Breaks keep working when the internet drops, and old weather is never shown as
  current.
- The team can tell a sponsor how many times their logo was shown.

## Not in this piece

Trivia, local events, network-wide campaigns, sports scores, market figures,
breaks on canvas screens, viewer interaction, billing sponsors.

## What would make it a failure

- Weather for the wrong place.
- A break on a screen whose customer switched it off.
- A break that restarts or interrupts the customer's content.
- A black or half-drawn screen when weather is unavailable.

## Behaviour

**When breaks happen.** At the end of the content item that is playing once
3 minutes have passed since the last break. It lasts 15 seconds. An item is
never cut short. LyneSign's team can change both numbers for the whole platform.
Breaks happen on playlist content, whether it comes from the screen's playlist, a
schedule or a campaign. A screen showing nothing gets no breaks.

**The weather card.**

```
+--------------------------------------------------+
|  Winter Haven              Sponsored by [ LOGO ] |
|  57°F  Mostly cloudy                  62° / 47°  |
|  1PM 58°   2PM 60°   3PM 62°   4PM 62°   5PM 59° |
|  Tue 62°   Wed 60°   Thu 65°   Fri 68°   Sat 68° |
+--------------------------------------------------+
```

The location's city, the temperature and conditions now, today's high and low,
the next 5 hours and the next 5 days. A portrait screen stacks the same parts.
Temperatures use the location's unit, and if it has none, Fahrenheit in the US
and Celsius elsewhere. LyneSign's own design, not a copy of another product's.

**Old weather.** A forecast fetched more than 3 hours ago is not shown. The
screen carries on with its content. After a restart with no internet, weather waits until the
internet returns, because a Pi 4 cannot tell how old its copy is.

**Sponsors.** A sponsor has a name, a logo, a first and last day, and where it
appears: everywhere, or chosen states or regions. It can be switched off. When
several apply to a screen they take turns. With none, the weather shows with no
sponsor line.

**Who can do what.**

- LyneSign Owner and Manager: add and edit sponsors, set how often breaks happen,
  see how many times each sponsor was shown, per day. Support cannot.
- Customer roles that can edit a screen: switch breaks on or off for it. They are
  on by default.

**Where a screen is.** Today the Locations form asks for no address at all, and a
location cannot be edited. This piece adds city, state and country to the form
and lets a location be edited. When a location is saved, those are looked up to
get map coordinates, and the place that was matched is shown so a wrong match can
be corrected. Locations that already have a city are looked up once. A location
with no match gets no weather, and the Locations page says so.

## Approaches to getting breaks onto the screen

1. **Mix them into the content list the screen already receives.** Smallest
   player change, but every weather update rewrites the content list, and old
   weather stays in it while the screen is offline.
2. **Send breaks separately and let the player slot them in. Chosen.** The
   content loop is untouched, the player can drop old weather by itself, and
   trivia and events can use the same slot.
3. **Have the server draw the weather as a picture.** No player change, but an
   old picture keeps showing offline, and it needs a drawing service.

## Constraints

- The server fetches the weather, not the screen, and reuses one forecast for
  every screen at a location, refreshed at most every 30 minutes.
- The weather and place lookup services must permit commercial use on public
  screens. Any credit line they require appears on the card.
- A screen needs the updated player installed once. A screen on the old player
  keeps playing its content with no breaks.
- Sponsor logos are images; they are kept on the screen for offline use.

## Weather service

Screens are in the US for now, so weather comes from the US National Weather
Service: free to use for any purpose, with no key. A location outside the US gets
no weather, the same as one with no match. The service sits behind a small
interface so that another can be added when screens leave the US.

## Left to the builder

Data model, the card's styling, the place lookup service, how plays are recorded,
and how the sync response carries breaks.

## Proof it works

- A break appears after 3 minutes, at an item boundary, and content resumes where
  it was.
- With the network unplugged, weather shows until it is 3 hours old, then stops.
- A screen with breaks off never shows one.
- A sponsor limited to a state appears only there; its count matches what aired.
