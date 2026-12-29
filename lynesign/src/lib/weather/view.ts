/**
 * What a weather card shows at a given moment. Pure, and imports nothing but its
 * types: the Raspberry Pi player page is built from this file too.
 */

import type { WeatherCard, WeatherView } from "./types";

/** A forecast fetched longer ago than this is not shown. */
export const MAX_AGE_MS = 3 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;

/** The card as of `now`, or null when it is too old to show. */
export function viewOf(card: WeatherCard, now: Date): WeatherView | null {
  const time = now.getTime();
  if (time - Date.parse(card.fetchedAt) > MAX_AGE_MS) return null;
  // The current hour, or the next one if the forecast starts later than now.
  const index = card.hours.findIndex((hour) => Date.parse(hour.at) + HOUR_MS > time);
  if (index < 0) return null;

  const current = card.hours[index];
  const today = card.days.find((day) => day.date === current.date);
  return {
    place: card.place,
    unit: card.unit,
    now: { temperature: current.temperature, condition: current.condition, icon: current.icon },
    today: { high: today?.high ?? null, low: today?.low ?? null },
    hours: card.hours
      .slice(index + 1, index + 6)
      .map(({ label, temperature }) => ({ label, temperature })),
    days: card.days
      .filter((day) => day.date > current.date)
      .slice(0, 5)
      .map(({ label, high, low, icon }) => ({ label, high, low, icon })),
  };
}
