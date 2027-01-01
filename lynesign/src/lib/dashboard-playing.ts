import { Prisma, type MediaKind } from "@prisma/client";
import { playbackEventRawFilter, REPORT_TRANSACTION } from "@/lib/analytics/types";
import { realTimeZone } from "@/lib/devices/timing";
import { withOrgTransaction } from "@/lib/db/tenant";
import { zonedNow } from "@/lib/player/schedule";
import { storage } from "@/lib/storage";

const TILES = 5;
const LOCATIONS = 4;
const LIVE_MS = 5 * 60_000;
const URL_TTL_SECONDS = 3600;

export interface PlayingTile {
  mediaAssetId: string;
  name: string;
  kind: MediaKind;
  plays: number;
  screens: number;
  locations: string[];
  /** A play of it ended in the last five minutes. */
  live: boolean;
  /** The picture, or a video's poster. Never a video itself. */
  imageUrl: string | null;
  /** A video's short preview clip. */
  previewUrl: string | null;
}

export interface PlayingToday {
  totalPlays: number;
  /** The most played media, most first. */
  tiles: PlayingTile[];
  /** The busiest locations, most first, then "Other" for the rest. */
  byLocation: { name: string; plays: number }[];
}

type TileRow = {
  id: string;
  plays: number;
  screens: number;
  locations: string[];
  lastEndedAt: Date;
};

const sign = (key: string | null) =>
  key ? storage.createDownloadUrl(key, URL_TTL_SECONDS) : null;

/**
 * The first of the days it is now in `timeZones`, and the day after the last,
 * as a range of plays takes them. Each location then keeps only its own day.
 */
function daysInProgress(timeZones: string[], now: Date): { from: Date; to: Date } {
  const days = (timeZones.length ? timeZones : ["UTC"])
    .map((zone) => zonedNow(now, realTimeZone(zone) ?? "UTC").date)
    .sort();
  const midnight = (day: string) => new Date(`${day}T00:00:00.000Z`);
  return {
    from: midnight(days[0]),
    to: new Date(midnight(days[days.length - 1]).getTime() + 86_400_000),
  };
}

/**
 * What the organization's screens played today: the most played media and the
 * plays of each location. "Today" is the day it is where each screen is, and a
 * play is what the Analytics reports count as one.
 */
export async function getPlayingToday(
  organizationId: string,
  now: Date = new Date(),
): Promise<PlayingToday> {
  const { rows, places, assets } = await withOrgTransaction(
    organizationId,
    async (tx) => {
      const zones = await tx.location.findMany({ select: { timeZone: true } });
      const range = daysInProgress(
        zones.map((zone) => zone.timeZone),
        now,
      );
      const filter = await playbackEventRawFilter(tx, organizationId, range);
      const { joinSql, localTime } = filter;
      const whereSql = Prisma.sql`${filter.whereSql}
        AND ${localTime}::date = (${now.toISOString()}::timestamptz AT TIME ZONE l.zone)::date`;

      const places = await tx.$queryRaw<{ name: string; plays: number }[]>`
        SELECT l.name, count(*)::int AS plays
        FROM "PlaybackEvent" e
        ${joinSql}
        WHERE ${whereSql}
        GROUP BY l.id, l.name
        ORDER BY count(*) DESC, l.name
      `;
      const rows = await tx.$queryRaw<TileRow[]>`
        SELECT
          e."mediaAssetId" AS id,
          count(*)::int AS plays,
          count(DISTINCT e."screenId")::int AS screens,
          array_agg(DISTINCT l.name ORDER BY l.name) AS locations,
          max(e."airedAt" + make_interval(secs => e."durationSeconds")) AS "lastEndedAt"
        FROM "PlaybackEvent" e
        ${joinSql}
        JOIN "MediaAsset" m ON m.id = e."mediaAssetId" AND m."archivedAt" IS NULL
        WHERE ${whereSql}
        GROUP BY e."mediaAssetId"
        ORDER BY count(*) DESC, min(m.name), e."mediaAssetId"
        LIMIT ${TILES}
      `;
      const assets = await tx.mediaAsset.findMany({
        where: { id: { in: rows.map((row) => row.id) } },
        select: {
          id: true,
          name: true,
          kind: true,
          storageKey: true,
          thumbnailKey: true,
          previewKey: true,
        },
      });
      return { rows, places, assets };
    },
    REPORT_TRANSACTION,
  );

  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const tiles = await Promise.all(
    rows.map(async (row): Promise<PlayingTile> => {
      const asset = assetById.get(row.id)!;
      const picture = asset.kind === "IMAGE" ? asset.storageKey : null;
      return {
        mediaAssetId: row.id,
        name: asset.name,
        kind: asset.kind,
        plays: row.plays,
        screens: row.screens,
        locations: row.locations,
        live: now.getTime() - row.lastEndedAt.getTime() <= LIVE_MS,
        imageUrl: await sign(asset.thumbnailKey ?? picture),
        previewUrl: await sign(asset.previewKey),
      };
    }),
  );

  const rest = places.slice(LOCATIONS).reduce((sum, place) => sum + place.plays, 0);
  return {
    totalPlays: places.reduce((sum, place) => sum + place.plays, 0),
    tiles,
    byLocation: rest
      ? [...places.slice(0, LOCATIONS), { name: "Other", plays: rest }]
      : places,
  };
}
