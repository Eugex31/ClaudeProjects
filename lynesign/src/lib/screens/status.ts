/**
 * Whether a screen is online. Safe to import in the browser.
 */

import type { ScreenStatus } from "@prisma/client";

/** A screen's status, and the one more that is only shown: online and asleep. */
export type ShownStatus = ScreenStatus | "ASLEEP";

interface DerivableScreen {
  status: ScreenStatus;
  asleep?: boolean;
  lastSeenAt: Date | null;
  pollIntervalSeconds: number;
}

/**
 * A screen is ONLINE only when its stored status says so AND it has reported in
 * within three poll intervals. A stale `ONLINE` row is treated as offline.
 */
export function isScreenOnline(screen: DerivableScreen, nowMs: number): boolean {
  if (screen.status !== "ONLINE") return false;
  if (!screen.lastSeenAt) return false;
  const staleAfterMs = screen.pollIntervalSeconds * 3 * 1000;
  return nowMs - screen.lastSeenAt.getTime() <= staleAfterMs;
}

/**
 * The status to show. The stored one is only turned to OFFLINE by the worker,
 * which may not be running.
 */
export function shownStatus(screen: DerivableScreen, nowMs: number): ShownStatus {
  if (screen.status !== "ONLINE") return screen.status;
  if (!isScreenOnline(screen, nowMs)) return "OFFLINE";
  return screen.asleep ? "ASLEEP" : "ONLINE";
}
