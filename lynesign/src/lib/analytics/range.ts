/** The days a report is asked for, from its `from` and `to` query values. */

import { realTimeZone } from "@/lib/devices/timing";
import { zonedNow } from "@/lib/player/schedule";

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
/** The longest kept history (400 days) is the longest report. */
const MAX_SPAN_MS = 400 * DAY_MS;

/**
 * Parse a strict `"YYYY-MM-DD"` value into a UTC-midnight `Date`, or `null` when
 * it is absent, malformed, or not a real date.
 */
function parseYmd(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (Number.isNaN(Date.parse(value))) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

const ymd = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Today where it is latest among `timeZones`, yyyy-mm-dd. Plays count on the day
 * it was where they happened, so a default range ends on that one. A zone that
 * is not one is read as UTC, as the reports read it.
 */
export function latestDay(timeZones: string[], now: Date = new Date()): string {
  const days = timeZones.map((zone) => zonedNow(now, realTimeZone(zone) ?? "UTC").date);
  return days.sort().at(-1) ?? ymd(now);
}

/**
 * `from` and `to` as an `AnalyticsRange` takes them, and as the two days shown
 * in a form, `toDay` included. Each falls back to the 30 days that end `today`,
 * and both do when they are the wrong way round.
 */
export function reportRange(
  fromParam: string | null | undefined,
  toParam: string | null | undefined,
  today: string = ymd(new Date()),
): { from: Date; to: Date; fromDay: string; toDay: string } {
  const defaultTo = new Date(Date.parse(today) + DAY_MS);
  const defaultFrom = new Date(defaultTo.getTime() - DEFAULT_DAYS * DAY_MS);

  const lastDay = parseYmd(toParam);
  let from = parseYmd(fromParam) ?? defaultFrom;
  let to = lastDay ? new Date(lastDay.getTime() + DAY_MS) : defaultTo;
  if (from.getTime() >= to.getTime()) {
    from = defaultFrom;
    to = defaultTo;
  }
  if (to.getTime() - from.getTime() > MAX_SPAN_MS) from = new Date(to.getTime() - MAX_SPAN_MS);

  return { from, to, fromDay: ymd(from), toDay: ymd(new Date(to.getTime() - DAY_MS)) };
}
