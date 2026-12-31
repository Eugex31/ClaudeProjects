/**
 * Working hours of a week. Shared by the server, the forms and the Pi, so it
 * imports nothing that needs any one of them.
 */

import { zonedNow } from "../player/schedule";

/**
 * Minutes from midnight, opening then closing. A closing time at or before the
 * opening one is on the next day, so the same time twice is open all day.
 */
export type Day = [open: number, close: number] | null;

/** Sunday first, as `Date` counts them. */
export type Week = Day[];

/** The hours a screen keeps, and the clock they are read by. */
export type ScreenHours = { timeZone: string; week: Week };

export const ALL_DAY: Week = Array.from({ length: 7 }, () => [0, 0] as Day);

const isMinute = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < 24 * 60;

/** The week in a value from the database or the server, or null when it is none. */
export function parseWeek(value: unknown): Week | null {
  if (!Array.isArray(value) || value.length !== 7) return null;
  const fine = value.every(
    (day) => day === null || (Array.isArray(day) && day.length === 2 && day.every(isMinute)),
  );
  return fine ? (value as Week) : null;
}

/** The hours in what the server sent, or null when they cannot be followed. */
export function parseHours(value: unknown): ScreenHours | null {
  const { timeZone, week } = (value ?? {}) as { timeZone?: unknown; week?: unknown };
  const days = parseWeek(week);
  if (!days || typeof timeZone !== "string") return null;
  try {
    zonedNow(new Date(0), timeZone);
  } catch {
    return null;
  }
  return { timeZone, week: days };
}

/** Whether the hours include this moment, by the clock of that time zone. */
export function isOpen(week: Week, timeZone: string, now: Date): boolean {
  const { weekday, minute } = zonedNow(now, timeZone);
  const today = week[weekday];
  if (today) {
    const [open, close] = today;
    if (minute >= open && (close <= open || minute < close)) return true;
  }
  // Yesterday's hours can run past midnight.
  const before = week[(weekday + 6) % 7];
  return !!before && before[1] <= before[0] && minute < before[1];
}

/** Whose hours a screen keeps, in a few words. */
export function hoursLabel(screenHours: Week | null): string {
  if (screenHours === null) return "As location";
  return JSON.stringify(screenHours) === JSON.stringify(ALL_DAY) ? "All day" : "Custom";
}
