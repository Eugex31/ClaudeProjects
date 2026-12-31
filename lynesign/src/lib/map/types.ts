/**
 * What the Admin map shows. Safe to import in the browser.
 */

/** A location's pin: how many of its screens with a player are online. */
export type MapTone = "all" | "most" | "some" | "none" | "empty";

export interface MapLocation {
  id: string;
  name: string;
  /** Only on the Admin's map; an organization's own leaves it out. */
  customer?: string;
  /** "5716 Fondren Rd, Houston, TX 77036", with what is known of it. */
  address: string;
  latitude: number | null;
  longitude: number | null;
  online: number;
  offline: number;
  screens: { id: string; name: string; online: boolean; lastSeen: string }[];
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
