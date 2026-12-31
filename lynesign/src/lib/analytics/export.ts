/** The plays of a range as rows of a report: one per day, screen, media and source. */

import { withOrgTransaction } from "@/lib/db/tenant";

import { playbackEventRawFilter, REPORT_TRANSACTION, type AnalyticsRange } from "./types";

export type PlaysExportRow = {
  date: string; // yyyy-mm-dd, where the screen is
  location: string;
  screen: string;
  media: string;
  playedFrom: string;
  plays: number;
  seconds: number;
};

export async function getPlaysExport(
  orgId: string,
  range: AnalyticsRange,
): Promise<PlaysExportRow[]> {
  // The plays are added up by id first, so that the names are looked up once per
  // group and not once per play. `concat_ws` leaves out a name that is gone, so
  // the source is still said.
  return withOrgTransaction(orgId, async (tx) => {
    const { joinSql, whereSql, localTime } = await playbackEventRawFilter(tx, orgId, range);
    return tx.$queryRaw<PlaysExportRow[]>`
    SELECT
      g.date,
      g.location,
      g.screen,
      coalesce(m.name, 'Unattributed') AS media,
      CASE g.source
        WHEN 'campaign' THEN concat_ws(': ', 'Campaign', campaign.name)
        WHEN 'schedule' THEN concat_ws(': ', 'Schedule',
          coalesce(rule.name, ruled_playlist.name, ruled_campaign.name, 'Untitled'))
        WHEN 'canvas' THEN concat_ws(': ', 'Canvas', canvas.name)
        ELSE concat_ws(': ', 'Playlist', playlist.name)
      END AS "playedFrom",
      sum(g.plays)::int AS plays,
      sum(g.seconds)::float8 AS seconds
    FROM (
      SELECT
        to_char(${localTime}, 'YYYY-MM-DD') AS date,
        l.name AS location,
        s.name AS screen,
        e."screenId", e."mediaAssetId", e.source,
        e."playlistId", e."campaignId", e."scheduleRuleId", e."canvasId",
        count(*) AS plays,
        sum(e."durationSeconds") AS seconds
      FROM "PlaybackEvent" e
      ${joinSql}
      WHERE ${whereSql}
      GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
    ) g
    LEFT JOIN "MediaAsset" m ON m.id = g."mediaAssetId"
    LEFT JOIN "Campaign" campaign ON campaign.id = g."campaignId"
    LEFT JOIN "ScheduleRule" rule ON rule.id = g."scheduleRuleId"
    LEFT JOIN "Playlist" ruled_playlist ON ruled_playlist.id = rule."playlistId"
    LEFT JOIN "Campaign" ruled_campaign ON ruled_campaign.id = rule."campaignId"
    LEFT JOIN "Playlist" playlist ON playlist.id = g."playlistId"
    LEFT JOIN "Canvas" canvas ON canvas.id = g."canvasId"
    GROUP BY 1, 2, 3, 4, 5, g."screenId", g."mediaAssetId"
    ORDER BY 1, 2, 3, 4, 5
  `;
  }, REPORT_TRANSACTION);
}
