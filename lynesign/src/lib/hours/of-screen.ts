/**
 * The hours a screen keeps: its own, else its location's, by the location's clock.
 */

import { realTimeZone } from "@/lib/devices/timing";

import { parseWeek, type ScreenHours } from "./week";

/** Null when the screen is to stay on: no hours, or no clock to read them by. */
export function hoursOfScreen(
  screenHours: unknown,
  location: { hours: unknown; timeZone: string } | null,
): ScreenHours | null {
  const timeZone = realTimeZone(location?.timeZone);
  const week = parseWeek(screenHours) ?? parseWeek(location?.hours);
  return timeZone && week ? { timeZone, week } : null;
}
