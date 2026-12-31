/**
 * What the address on the location form makes of a location: its state, its time
 * zone and where it is on the map. A US location takes its time zone from the
 * ZIP code, and is placed at its street address or else at the centre of the ZIP
 * area. Server side only.
 */

import type { Location } from "@prisma/client";

import { realTimeZone } from "@/lib/devices/timing";
import type { LocationInput } from "@/lib/validation/locations";
import { geocodeStreet } from "./census-geocoder";
import { lookupPlace } from "./index";
import { isUsState, OUTSIDE_US } from "./us-states";
import { lookupZip } from "./zips";

const CHOOSE_STATE = "Choose a state, or Outside the US.";
const CHOOSE_ZONE = "Choose a time zone.";
const NOWHERE = { latitude: null, longitude: null, matchedPlace: null };

export type PlacedAddress = Pick<
  Location,
  "addressLine1" | "city" | "postalCode" | "region" | "countryCode" | "timeZone"
> &
  Partial<Pick<Location, "latitude" | "longitude" | "matchedPlace">>;

/**
 * The columns to save for the address in `form`, or why they cannot be. A
 * position is left out when the address is the one already on the map, so that
 * nothing is looked up for a change of name.
 */
export async function placeLocation(
  form: LocationInput,
  current: Location | null,
): Promise<{ error: string } | { data: PlacedAddress }> {
  const street = form.addressLine1 ?? null;
  const city = form.city ?? null;
  const zip = form.postalCode ?? null;
  const chosenZone = realTimeZone(form.timeZone) ? form.timeZone! : null;
  const address = { addressLine1: street, city, postalCode: zip };
  const unchanged = (region: string | null) =>
    current !== null &&
    current.addressLine1 === street &&
    current.city === city &&
    current.postalCode === zip &&
    current.region === region;

  if (form.region === OUTSIDE_US) {
    if (!chosenZone) return { error: CHOOSE_ZONE };
    const wasUs =
      current !== null &&
      (current.countryCode ? current.countryCode === "US" : isUsState(current.region));
    // A region and country from an import are not on the form, so they stay.
    const region = current && !wasUs ? current.region : null;
    const countryCode = current && !wasUs ? current.countryCode : null;
    const moved = current === null || wasUs || !unchanged(region);
    return {
      data: { ...address, region, countryCode, timeZone: chosenZone, ...(moved ? NOWHERE : {}) },
    };
  }

  const state = form.region?.toUpperCase() ?? "";
  if (!isUsState(state)) return { error: CHOOSE_STATE };
  if (!zip) return { error: "Enter the ZIP code." };
  const digits = /^(\d{5})(-\d{4})?$/.exec(zip)?.[1];
  if (!digits) return { error: "Enter a 5 digit ZIP code." };
  if (!city) return { error: "Enter the city." };

  const centre = lookupZip(digits);
  const timeZone = centre?.timeZone ?? chosenZone;
  if (!timeZone) return { error: CHOOSE_ZONE };
  const data = { ...address, region: state, countryCode: "US", timeZone };
  if (unchanged(state) && current?.matchedPlace && current.latitude !== null) return { data };

  const named = lookupPlace(city, state);
  const position =
    (street ? await geocodeStreet({ street, city, state, zip: digits }) : null) ?? centre ?? named;
  return {
    data: {
      ...data,
      latitude: position?.latitude ?? null,
      longitude: position?.longitude ?? null,
      // The weather card is named after this.
      matchedPlace: position ? (named?.label ?? `${city}, ${state}`) : null,
    },
  };
}
