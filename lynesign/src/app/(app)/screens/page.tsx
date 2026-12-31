import { Monitor } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

import { requireOrg } from "@/lib/auth/context";
import { can } from "@/lib/rbac/can";
import { nowPlayingLabel } from "@/lib/player/now-playing";
import { nowPlayingSchema, type NowPlaying } from "@/lib/validation/heartbeat";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/empty-state";
import { ScreenForm } from "@/components/app/screen-form";
import { ScreensTable, type ScreenTableRow } from "@/app/(app)/screens/screens-table";
import { shownStatus } from "@/lib/screens/status";
import { parseWeek } from "@/lib/hours/week";
import { SUMMARY_SCREENS, summarizeLocation } from "@/lib/locations/summary";

export const metadata = { title: "Screens" };

type ScreenRow = ScreenTableRow;

function lastSeenLabel(lastSeenAt: Date | null): string {
  if (!lastSeenAt) return "Never";
  return formatDistanceToNow(lastSeenAt, { addSuffix: true });
}

/**
 * Screens list for the active organization. Reads through the tenant facade, so
 * every row is scoped to the caller's org. Content managers and up get an "Add
 * screen" dialog; the plan's screen ceiling is enforced server-side by the
 * create action.
 */
export default async function ScreensPage() {
  const ctx = await requireOrg();

  const [screens, locations, playlists, canvases] = await Promise.all([
    ctx.db.screen.findMany({
      orderBy: { name: "asc" },
      include: {
        location: { select: { name: true } },
        playlist: { select: { name: true } },
        canvas: { select: { name: true } },
        // A Pi is LyneSign's own; only the one on this screen is read with it.
        device: { select: { tag: true, serial: true } },
      },
    }),
    ctx.db.location.findMany({ orderBy: { name: "asc" }, include: { screens: SUMMARY_SCREENS } }),
    ctx.db.playlist.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    ctx.db.canvas.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // The device reports ids only. Their names are read here through the tenant
  // facade, so an id from another organization resolves to nothing.
  const reported = screens.map(
    (screen) => nowPlayingSchema.safeParse(screen.nowPlaying).data ?? null,
  );
  const reportedIds = (key: Exclude<keyof NowPlaying, "source">): string[] => [
    ...new Set(reported.flatMap((np) => np?.[key] ?? [])),
  ];
  const [campaigns, rules, reportedCanvases, reportedPlaylists] = await Promise.all([
    ctx.db.campaign.findMany({
      where: { id: { in: reportedIds("campaignId") } },
      select: { id: true, name: true },
    }),
    ctx.db.scheduleRule.findMany({
      where: { id: { in: reportedIds("scheduleRuleId") } },
      select: {
        id: true,
        name: true,
        playlist: { select: { name: true } },
        campaign: { select: { name: true } },
      },
    }),
    ctx.db.canvas.findMany({
      where: { id: { in: reportedIds("canvasId") } },
      select: { id: true, name: true },
    }),
    ctx.db.playlist.findMany({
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
    canvases: byId(reportedCanvases),
    playlists: byId(reportedPlaylists),
  };

  const canAssignPlaylist = can(ctx.actor, "playlist.assign");
  const canUpdateScreen = can(ctx.actor, "screen.update");

  const now = new Date().getTime();
  // Described as the Locations list describes them.
  const places = locations.map((location) => {
    const { id, name, address, timeZone, hours } = summarizeLocation(location, new Date(now));
    return { id, name, address, timeZone, hours };
  });
  const rows: ScreenRow[] = screens.map((screen, i) => ({
    id: screen.id,
    name: screen.name,
    // As the Admin names it.
    piId: screen.device ? (screen.device.tag ?? screen.device.serial) : null,
    locationId: screen.locationId,
    locationName: screen.location?.name ?? "Unassigned",
    status: shownStatus(screen, now),
    lastSeen: lastSeenLabel(screen.lastSeenAt),
    playlistId: screen.playlistId,
    canvasId: screen.canvasId,
    playlistName: screen.playlist?.name ?? null,
    canvasName: screen.canvas?.name ?? null,
    nowPlaying: nowPlayingLabel(reported[i], names),
    lowSpace: screen.lowSpace,
    breaksEnabled: screen.breaksEnabled,
    hours: parseWeek(screen.hours),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Screens"
        description="Every display on your network. Add a screen to get a pairing code, then enter it on the device to bring it online."
        actions={
          <ScreenForm
            locations={places}
            playlists={playlists}
            canAssignPlaylist={canAssignPlaylist}
          />
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={Monitor}
          title="No screens yet"
          description="Add your first screen to start showing content."
          action={
            <ScreenForm
              locations={places}
              playlists={playlists}
              canAssignPlaylist={canAssignPlaylist}
            />
          }
        />
      ) : (
        <ScreensTable
          rows={rows}
          locations={places}
          playlists={playlists}
          canvases={canvases}
          canUpdate={canUpdateScreen}
        />
      )}
      <AutoRefresh />
    </div>
  );
}
