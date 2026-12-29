/**
 * One forecast per place, shared by every screen there and kept in the database
 * so that a restart, or a second server, does not ask the weather service again.
 */

import type { Location } from "@prisma/client";
// `WeatherForecast` is a global table: a forecast belongs to a place, not to an
// organization. The location itself is written through the tenant client.
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { logger } from "@/lib/logging";
import { lookupPlace } from "@/lib/places";
import { US_STATES } from "@/lib/places/us-states";
import { nwsForecast, type Forecast } from "./nws";
import type { WeatherCard } from "./types";
import { MAX_AGE_MS } from "./view";

const FRESH_MS = 30 * 60 * 1000;
/** How long a failed fetch is left alone before the next try. */
const RETRY_MS = 5 * 60 * 1000;
/** The longest a caller is held. The fetch has longer, and carries on. */
const WAIT_MS = 5_000;

/** A forecast in Fahrenheit and when it was fetched. */
type Fetched = Forecast & { fetchedAt: Date };

/** What a place has saved, and the fetch of a new forecast if it was time for one. */
type Looked = {
  saved: Fetched | null;
  /** Never rejects: it may have nobody left waiting on it. */
  next: Promise<Fetched | null> | null;
};

/** The places being read or fetched right now, so that calls at once share it. */
const pending = new Map<string, Promise<Looked>>();

/**
 * Where to ask the weather for, or null for a location that gets none. A
 * location not yet matched to a place is looked up by city and state, and the
 * match is saved. Coordinates with no matched place are not trusted on their own.
 */
async function placeOf(location: Location) {
  const state = location.region?.trim().toUpperCase() ?? "";
  const isState = US_STATES.some((s) => s.code === state);
  if (location.countryCode === null ? !isState : location.countryCode !== "US") return null;

  const { latitude, longitude, matchedPlace } = location;
  if (matchedPlace && latitude !== null && longitude !== null) {
    return { latitude, longitude, label: matchedPlace };
  }

  const match = location.city ? lookupPlace(location.city, state) : null;
  if (!match) return null;
  // Only if the address is still the one that was looked up.
  await forOrg(location.organizationId).location.updateMany({
    where: { id: location.id, city: location.city, region: location.region, matchedPlace: null },
    data: {
      latitude: match.latitude,
      longitude: match.longitude,
      matchedPlace: match.label,
      countryCode: "US",
    },
  });
  return match;
}

async function fetchAndSave(
  key: string,
  latitude: number,
  longitude: number,
  now: Date,
  fetchImpl?: typeof fetch,
): Promise<Fetched | null> {
  try {
    const { timeZone, hours, days } = await nwsForecast(latitude, longitude, fetchImpl);
    await prisma.weatherForecast.update({
      where: { key },
      data: { timeZone, data: { hours, days }, fetchedAt: now },
    });
    return { timeZone, hours, days, fetchedAt: now };
  } catch (err) {
    logger.warn({ err, key }, "weather fetch failed");
    return null;
  }
}

async function look(
  key: string,
  latitude: number,
  longitude: number,
  now: Date,
  fetchImpl?: typeof fetch,
): Promise<Looked> {
  const row = await prisma.weatherForecast.findUnique({ where: { key } });
  const saved: Fetched | null =
    row?.data && row.fetchedAt && row.timeZone
      ? {
          ...(row.data as unknown as Pick<Forecast, "hours" | "days">),
          timeZone: row.timeZone,
          fetchedAt: row.fetchedAt,
        }
      : null;
  const fresh = saved && now.getTime() - saved.fetchedAt.getTime() < FRESH_MS;
  const triedLately = row && now.getTime() - row.attemptedAt.getTime() < RETRY_MS;
  if (fresh || triedLately) return { saved, next: null };

  // Written before asking, so that no other server asks while this is under way.
  await prisma.weatherForecast.upsert({
    where: { key },
    create: { key, attemptedAt: now },
    update: { attemptedAt: now },
  });
  return { saved, next: fetchAndSave(key, latitude, longitude, now, fetchImpl) };
}

/** What `job` gives, or null if it has not within `ms`. The job itself carries on. */
function within<T>(job: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([job, late]).finally(() => clearTimeout(timer));
}

/** What a place's forecast is kept under. */
export function forecastKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
}

async function forecastAt(
  latitude: number,
  longitude: number,
  now: Date,
  fetchImpl?: typeof fetch,
): Promise<Fetched | null> {
  const key = forecastKey(latitude, longitude);
  let looking = pending.get(key);
  if (!looking) {
    looking = look(key, latitude, longitude, now, fetchImpl);
    pending.set(key, looking);
    // The place stays taken until its fetch ends, not just while someone waits.
    const free = () => pending.delete(key);
    looking.then(({ next }) => next).then(free, free);
  }

  const { saved, next } = await looking;
  // One that may still be shown is returned at once, and a new one comes later.
  if (saved && now.getTime() - saved.fetchedAt.getTime() <= MAX_AGE_MS) return saved;
  return next ? within(next, WAIT_MS) : null;
}

function cardOf(
  forecast: Fetched,
  place: string,
  unit: WeatherCard["unit"],
): WeatherCard {
  const degrees = (f: number) => (unit === "C" ? Math.round(((f - 32) * 5) / 9) : f);
  const orNone = (f: number | null) => (f === null ? null : degrees(f));
  return {
    place,
    unit,
    fetchedAt: forecast.fetchedAt.toISOString(),
    hours: forecast.hours.map((hour) => ({ ...hour, temperature: degrees(hour.temperature) })),
    days: forecast.days.map((day) => ({ ...day, high: orNone(day.high), low: orNone(day.low) })),
  };
}

/**
 * The weather card for a location and the time zone there, or null when there is
 * none to show. Never throws, and waits no more than 5 seconds for the weather
 * service, so that it is safe to call while a screen waits. A fetch that takes
 * longer is still saved for the next call.
 */
export async function weatherFor(
  location: Location,
  now: Date,
  deps: { fetch?: typeof fetch } = {},
): Promise<{ card: WeatherCard; timeZone: string } | null> {
  try {
    const place = await placeOf(location);
    if (!place) return null;
    const forecast = await forecastAt(place.latitude, place.longitude, now, deps.fetch);
    if (!forecast) return null;
    // "Winter Haven, FL" is shown as "Winter Haven".
    const name = place.label.replace(/,[^,]*$/, "");
    const unit = location.temperatureUnit === "C" ? "C" : "F";
    return { card: cardOf(forecast, name, unit), timeZone: forecast.timeZone };
  } catch (err) {
    logger.error({ err, locationId: location.id }, "weather failed");
    return null;
  }
}
