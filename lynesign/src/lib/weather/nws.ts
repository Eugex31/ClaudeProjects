/**
 * The US National Weather Service forecast, https://api.weather.gov. Free for
 * any use and needs no key, but asks every caller to name itself.
 */

import { z } from "zod";
import type { ForecastDay, ForecastHour, WeatherIcon } from "./types";

export type Forecast = { timeZone: string; hours: ForecastHour[]; days: ForecastDay[] };

/**
 * For the whole forecast, all three requests. A first request for a place can
 * take over 10 seconds, so nobody should be kept waiting on this: see `cache.ts`.
 */
const TIMEOUT_MS = 30_000;

/** The card never looks further ahead than this, so the rest is not kept. */
const HOURS_KEPT = 24;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pointSchema = z.object({
  properties: z.object({
    timeZone: z.string().min(1),
    forecast: z.url(),
    forecastHourly: z.url(),
  }),
});

const forecastSchema = z.object({
  properties: z.object({
    periods: z
      .array(
        z.object({
          // Local time with its offset, such as 2026-12-28T13:00:00-05:00.
          startTime: z.iso.datetime({ offset: true }),
          isDaytime: z.boolean(),
          temperature: z.number(),
          temperatureUnit: z.literal("F"),
          shortForecast: z.string(),
        }),
      )
      .min(1),
  }),
});

type Period = z.infer<typeof forecastSchema>["properties"]["periods"][number];

function iconOf(condition: string, isDaytime: boolean): WeatherIcon {
  const sky = condition.toLowerCase();
  // What falls matters more than what the sky looks like, so it is asked first.
  if (/thunder|t-storms/.test(sky)) return "storm";
  if (/snow|flurr|sleet|blizzard|wintry|ice pellets|freezing (rain|drizzle)/.test(sky)) return "snow";
  if (/rain|shower|drizzle/.test(sky)) return "rain";
  if (/fog|haze|smoke|dust|mist/.test(sky)) return "fog";
  if (sky.includes("partly")) return "partly";
  if (/cloud|overcast/.test(sky)) return "cloud";
  return isDaytime ? "sun" : "moon";
}

// The date and hour are read straight from the text, which is in the location's
// own time, so the server's time zone never comes into it.
function hourOf(period: Period): ForecastHour {
  const hour = Number(period.startTime.slice(11, 13));
  return {
    at: period.startTime,
    date: period.startTime.slice(0, 10),
    label: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`,
    temperature: period.temperature,
    condition: period.shortForecast,
    icon: iconOf(period.shortForecast, period.isDaytime),
  };
}

/** One entry per date: the day period gives the high, the night one the low. */
function daysOf(periods: Period[]): ForecastDay[] {
  const days = new Map<string, ForecastDay>();
  for (const period of periods) {
    const date = period.startTime.slice(0, 10);
    const condition = period.shortForecast;
    const icon = iconOf(condition, period.isDaytime);
    let day = days.get(date);
    if (!day) {
      const label = WEEKDAYS[new Date(date).getUTCDay()];
      day = { date, label, high: null, low: null, icon, condition };
      days.set(date, day);
    }
    if (period.isDaytime) {
      day.high = period.temperature;
      day.icon = icon;
      day.condition = condition;
    } else {
      day.low = period.temperature;
    }
  }
  return [...days.values()];
}

async function read(
  latitude: number,
  longitude: number,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Forecast> {
  const headers = {
    "User-Agent": process.env.WEATHER_USER_AGENT || "LyneSign-signage",
    Accept: "application/geo+json",
  };
  const get = async (url: string): Promise<unknown> => {
    const response = await fetchImpl(url, { headers, signal, cache: "no-store" });
    if (!response.ok) throw new Error(`The weather service answered ${response.status} for ${url}`);
    return response.json();
  };

  // The service takes at most 4 decimals.
  const point = `${Number(latitude.toFixed(4))},${Number(longitude.toFixed(4))}`;
  const { properties } = pointSchema.parse(await get(`https://api.weather.gov/points/${point}`));
  const [hourly, daily] = await Promise.all([
    get(properties.forecastHourly),
    get(properties.forecast),
  ]);

  return {
    timeZone: properties.timeZone,
    hours: forecastSchema.parse(hourly).properties.periods.slice(0, HOURS_KEPT).map(hourOf),
    days: daysOf(forecastSchema.parse(daily).properties.periods),
  };
}

/**
 * The forecast for a US point, in Fahrenheit. Throws on any answer that cannot
 * be used, and after 30 seconds.
 */
export async function nwsForecast(
  latitude: number,
  longitude: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Forecast> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A race as well as the signal, so that a fetch which does not heed the signal
  // still cannot hold the caller.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error("The weather service took too long."));
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(latitude, longitude, fetchImpl, abort.signal), deadline]);
  } finally {
    clearTimeout(timer);
    // Drops a request still running because the other one failed.
    abort.abort();
  }
}
