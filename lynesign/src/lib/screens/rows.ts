/**
 * An organization's screens as its pages show them: the list and each screen's
 * own page.
 */

import { formatDistanceToNow } from "date-fns";

import type { forOrg } from "@/lib/db/tenant";
import { parseWeek, type Week } from "@/lib/hours/week";
import { nowPlayingLabel } from "@/lib/player/now-playing";
import { shownStatus, type ShownStatus } from "@/lib/screens/status";
import { nowPlayingSchema, type NowPlaying } from "@/lib/validation/heartbeat";

export interface ScreenRow {
  id: string;
  name: string;
  /** The Pi on this screen, or null for none. */
  piId: string | null;
  locationId: string;
  locationName: string;
  status: ShownStatus;
  lastSeen: string;
  playlistId: string | null;
  canvasId: string | null;
  playlistName: string | null;
  canvasName: string | null;
  /** Label of what the player last reported, or null if it never has. */
  nowPlaying: string | null;
  lowSpace: boolean;
  /** The weather's switch. */
  breaksEnabled: boolean;
  triviaEnabled: boolean;
  networkEnabled: boolean;
  /** Its own working hours, or null for those of its location. */
  hours: Week | null;
}

/** All of the organization's screens by name, or the one asked for. */
export async function loadScreens(
  db: ReturnType<typeof forOrg>,
  where: { id?: string } = {},
): Promise<ScreenRow[]> {
  const screens = await db.screen.findMany({
    where,
    orderBy: { name: "asc" },
    include: {
      location: { select: { name: true } },
      playlist: { select: { name: true } },
      canvas: { select: { name: true } },
      // A Pi is LyneSign's own; only the one on this screen is read with it.
      device: { select: { tag: true, serial: true } },
    },
  });

  // The device reports ids only. Their names are read here through the tenant
  // facade, so an id from another organization resolves to nothing.
  const reported = screens.map(
    (screen) => nowPlayingSchema.safeParse(screen.nowPlaying).data ?? null,
  );
  const reportedIds = (key: Exclude<keyof NowPlaying, "source">): string[] => [
    ...new Set(reported.flatMap((np) => np?.[key] ?? [])),
  ];
  const [campaigns, rules, canvases, playlists] = await Promise.all([
    db.campaign.findMany({
      where: { id: { in: reportedIds("campaignId") } },
      select: { id: true, name: true },
    }),
    db.scheduleRule.findMany({
      where: { id: { in: reportedIds("scheduleRuleId") } },
      select: {
        id: true,
        name: true,
        playlist: { select: { name: true } },
        campaign: { select: { name: true } },
      },
    }),
    db.canvas.findMany({
      where: { id: { in: reportedIds("canvasId") } },
      select: { id: true, name: true },
    }),
    db.playlist.findMany({
      where: { id: { in: reportedIds("playlistId") } },
      select: { id: true, name: true },
    }),
  ]);
  const byId = (items: Array<{ id: string; name: string }>) =>
    new Map(items.map((item) => [item.id, item.name]));
  const names = {
    campaigns: byId(campaigns),
    // A rule's name is optional; fall back to what it plays, as the week grid does.
    rules: byId(
      rules.map((rule) => ({
        id: rule.id,
        name: rule.name ?? rule.playlist?.name ?? rule.campaign?.name ?? "Untitled",
      })),
    ),
    canvases: byId(canvases),
    playlists: byId(playlists),
  };

  const now = new Date().getTime();
  return screens.map((screen, i) => ({
    id: screen.id,
    name: screen.name,
    // As the Admin names it.
    piId: screen.device ? (screen.device.tag ?? screen.device.serial) : null,
    locationId: screen.locationId,
    locationName: screen.location?.name ?? "Unassigned",
    status: shownStatus(screen, now),
    lastSeen: screen.lastSeenAt
      ? formatDistanceToNow(screen.lastSeenAt, { addSuffix: true })
      : "Never",
    playlistId: screen.playlistId,
    canvasId: screen.canvasId,
    playlistName: screen.playlist?.name ?? null,
    canvasName: screen.canvas?.name ?? null,
    nowPlaying: nowPlayingLabel(reported[i], names),
    lowSpace: screen.lowSpace,
    breaksEnabled: screen.breaksEnabled,
    triviaEnabled: screen.triviaEnabled,
    networkEnabled: screen.networkEnabled,
    hours: parseWeek(screen.hours),
  }));
}

/** A report from a screen that is not online may be stale, so it says so. */
export function nowPlayingText(row: Pick<ScreenRow, "nowPlaying" | "status">): string {
  if (row.nowPlaying == null) return "Not reported";
  const current = row.status === "ONLINE" || row.status === "ASLEEP";
  return current ? row.nowPlaying : `Last reported: ${row.nowPlaying}`;
}
