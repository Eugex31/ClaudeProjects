# ZIP based locations and the Admin map

Approved by Eugenio on 2026-12-31.

## Why

Locations were placed by city only, the time zone was free text (a saved
"America/Houston" blocked a Pi from being assigned) and screen lists showed
Online for screens that had not reported in days.

## Location form

- Fields: name, parent, street address, ZIP code, city, state, locale.
- A US location needs a ZIP code (5 digits, ZIP+4 accepted) and a city.
- The time zone is set from the ZIP code and cannot be edited.
- A ZIP the list does not have, or a location outside the US, gets a dropdown
  of real time zones. No free text anywhere.
- The state is chosen from a list, or "Outside the US". Neither is preselected.

## Position

- From street, city, state and ZIP with the US Census geocoder (free, no key).
- Without a street, or when the lookup finds nothing or fails, the centre of the
  ZIP area from the built in list.
- `src/lib/places/us-zips.json` is built from the Census ZCTA Gazetteer by
  `scripts/build-zips.mjs`. The time zone of each ZIP is worked out then, with
  geo-tz, so nothing is looked up for it at run time.
- `scripts/backfill-zips.ts` does the same for locations saved before.

## Status

A screen is shown Online only if it reported within three poll intervals, on
every page, whether or not the background worker runs.

## Admin map (`/admin/locations/map`)

Listed under Admin, Locations (`/admin/locations`): a table of every
organization's locations with address and screens online and offline.

- For anyone who may view devices. All customers.
- One pin per location. Green: all its screens online. Light green: more than
  half. Yellow: half or fewer. Red: none. Grey: no screen has a player.
- Only screens with a player count.
- A list beside it: location, customer, address with ZIP, online and offline
  counts, and a search over those. Choosing one shows its screens on the map.
- Locations without a position are listed and marked "Not on the map".
- Tiles: OpenFreeMap. Drawing: MapLibre GL.

## Organization map (`/locations/map`)

Added on 2026-12-31 at Eugenio's request. Every member of an organization that is
not blocked sees the same map with only their own locations. It is listed under
Locations in the menu.

## Left out

License status, export and hide buttons.
