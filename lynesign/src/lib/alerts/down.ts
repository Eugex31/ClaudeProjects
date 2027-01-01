/**
 * When a Pi counts as down. The dashboard and the worker that sends the alerts
 * both ask here.
 */

import { isOpen, type ScreenHours } from "@/lib/hours/week";

const MINUTE_MS = 60_000;

/** How long a Pi is silent, within its hours, before it is down. */
export const SILENT_MS = 10 * MINUTE_MS;

/**
 * Pis last heard within this of one that is down failed with it, and go in the
 * same alert without waiting for their own 10 minutes.
 */
export const TOGETHER_MS = 2 * MINUTE_MS;

export type Watched = {
  lastSeenAt: Date | null;
  /** Null when the screen is always to be on. */
  hours: ScreenHours | null;
};

/** Whether the hours were open at every minute of the `ms` up to now. */
export function openThroughout(hours: ScreenHours, now: Date, ms: number): boolean {
  for (let back = 0; back <= ms; back += MINUTE_MS) {
    if (!isOpen(hours.week, hours.timeZone, new Date(now.getTime() - back))) return false;
  }
  return true;
}

/**
 * Whether the Pi has been silent for `ms`, all of it within its hours. Silence
 * before `since` does not count.
 */
export function isDown(
  { lastSeenAt, hours }: Watched,
  now: Date,
  ms: number,
  since?: Date,
): boolean {
  if (!lastSeenAt) return false;
  const from = Math.max(lastSeenAt.getTime(), since?.getTime() ?? 0);
  if (now.getTime() - from < ms) return false;
  return !hours || openThroughout(hours, now, ms);
}
