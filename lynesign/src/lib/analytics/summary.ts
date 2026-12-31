import { withOrgTransaction } from "@/lib/db/tenant";

import { playbackEventRawFilter, REPORT_TRANSACTION, type AnalyticsRange } from "./types";

/**
 * Four scalar totals over `PlaybackEvent` for the analytics summary tiles, in one
 * query inside `withOrgTransaction`, so guard layer 1 and the Postgres RLS GUC
 * both scope the organization. A removed screen's plays count, but it is not one
 * of the screens reporting.
 */
export async function getPlaybackSummary(
  orgId: string,
  range: AnalyticsRange,
): Promise<{
  totalPlays: number;
  totalPlaySeconds: number;
  reportingScreens: number;
  distinctAssets: number;
}> {
  const [totals] = await withOrgTransaction(orgId, async (tx) => {
    const { joinSql, whereSql } = await playbackEventRawFilter(tx, orgId, range);
    return tx.$queryRaw<Array<{ plays: number; seconds: number; screens: number; assets: number }>>`
    SELECT
      count(*)::int AS plays,
      coalesce(sum(e."durationSeconds"), 0)::float8 AS seconds,
      (count(DISTINCT e."screenId") FILTER (WHERE s."archivedAt" IS NULL))::int AS screens,
      count(DISTINCT e."mediaAssetId")::int AS assets
    FROM "PlaybackEvent" e
    ${joinSql}
    WHERE ${whereSql}
  `;
  }, REPORT_TRANSACTION);

  return {
    totalPlays: totals.plays,
    totalPlaySeconds: totals.seconds,
    reportingScreens: totals.screens,
    distinctAssets: totals.assets,
  };
}
