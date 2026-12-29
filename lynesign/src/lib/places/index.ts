/**
 * Finds the map coordinates of a US city or place, from the Census data built by
 * `scripts/build-places.mjs`. No network and no key. Server side only: the data
 * is too large to send to a browser.
 */

import data from "./us-places.json";

type Place = [name: string, latitude: number, longitude: number];

const PLACES = data as unknown as Record<string, Place[]>;

/** Other ways people write a name, by state, both sides as `matchKey` gives them. */
const OTHER_NAMES: Record<string, string> = {
  "NY|new york city": "new york",
};

const byState = new Map<string, Map<string, Place>>();

/** What two spellings of one name have in common. */
function matchKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\u2019/g, "'")
    .replace(/[\s-]+/g, " ")
    .trim()
    .replace(/\bsaint\b/g, "st")
    .replace(/\bft\b/g, "fort")
    .replace(/\bmt\b/g, "mount");
}

function placesIn(state: string): Map<string, Place> | null {
  if (!Object.hasOwn(PLACES, state)) return null;
  let places = byState.get(state);
  if (!places) {
    places = new Map();
    for (const place of PLACES[state]) {
      const key = matchKey(place[0]);
      // The list is in order of preference, so the first one stays.
      if (!places.has(key)) places.set(key, place);
    }
    byState.set(state, places);
  }
  return places;
}

/** The place of that name in that state, or null. */
export function lookupPlace(
  city: string,
  state: string,
): { latitude: number; longitude: number; label: string } | null {
  const code = state.trim().toUpperCase();
  const key = matchKey(city);
  const place = placesIn(code)?.get(OTHER_NAMES[`${code}|${key}`] ?? key);
  if (!place) return null;
  const [name, latitude, longitude] = place;
  return { latitude, longitude, label: `${name}, ${code}` };
}
