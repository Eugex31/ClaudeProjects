/**
 * What a weather card shows at a given moment. Pure, and imports nothing but its
 * types: the Raspberry Pi player page is built from this file too.
 */

import type { WeatherCard, WeatherView } from "./types";

/** A forecast fetched longer ago than this is not shown. */
export const MAX_AGE_MS = 3 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const DAYS_SHOWN = 4;

/** The card as of `now`, or null when it is too old to show. */
export function viewOf(card: WeatherCard, now: Date): WeatherView | null {
  const time = now.getTime();
  if (time - Date.parse(card.fetchedAt) > MAX_AGE_MS) return null;
  // The current hour, or the next one if the forecast starts later than now.
  // It says which date it is where the screen is.
  const current = card.hours.find((hour) => Date.parse(hour.at) + HOUR_MS > time);
  if (!current) return null;

  return {
    unit: card.unit,
    days: card.days
      // In the evening the forecast has no high left for today.
      .filter(({ date, high }) => date > current.date || (date === current.date && high !== null))
      .slice(0, DAYS_SHOWN)
      .map(({ label, high, low, icon, condition }) => ({
        label,
        high,
        low,
        icon,
        // A forecast saved before conditions were kept has none.
        condition: condition ?? "",
      })),
  };
}
