/**
 * The centre and time zone of a US ZIP code, from the data built by
 * `scripts/build-zips.mjs`. No network and no key. Server side only: the data is
 * too large to send to a browser.
 */

import data from "./us-zips.json";

const { zones, zips } = data as unknown as {
  zones: string[];
  zips: Record<string, [latitude: number, longitude: number, zone: number]>;
};

export interface ZipPlace {
  latitude: number;
  longitude: number;
  timeZone: string;
}

/** Null for anything that is not a ZIP or ZIP+4 in the list. */
export function lookupZip(zip: string): ZipPlace | null {
  const code = /^(\d{5})(-\d{4})?$/.exec(zip.trim())?.[1];
  if (!code || !Object.hasOwn(zips, code)) return null;
  const [latitude, longitude, zone] = zips[code];
  return { latitude, longitude, timeZone: zones[zone] };
}
