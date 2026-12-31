/**
 * What the Admin map shows. Safe to import in the browser.
 */

import type { LocationSummary } from "@/lib/locations/summary";

/** A location's pin: how many of its screens with a player are online. */
export type MapTone = "all" | "most" | "some" | "none" | "empty";

/** What the list says of a location, and where it is. */
export interface MapLocation extends LocationSummary {
  /** Only on the Admin's map; an organization's own leaves it out. */
  customer?: string;
  latitude: number | null;
  longitude: number | null;
  /** The screens with a player, for the pin's popup. */
  players: { id: string; name: string; online: boolean; lastSeen: string }[];
}

export function toneOf(online: number, offline: number): MapTone {
  if (online + offline === 0) return "empty";
  if (offline === 0) return "all";
  if (online === 0) return "none";
  return online > offline ? "most" : "some";
}

export const TONES: Record<MapTone, { label: string; color: string }> = {
  all: { label: "All online", color: "#15803d" },
  most: { label: "More than half online", color: "#84cc16" },
  some: { label: "Half or fewer online", color: "#eab308" },
  none: { label: "Offline", color: "#dc2626" },
  empty: { label: "No player", color: "#9ca3af" },
};
