import { Prisma } from "@prisma/client";

import type { TenantTransactionClient } from "@/lib/db/tenant";

/**
 * The days and target every analytics read is scoped by. `from` and `to` are
 * calendar days, each given as its UTC midnight, `from` inclusive and `to`
 * exclusive. A play belongs to the day it was where its screen is. `locationId`,
 * `screenId` and `mediaAssetId` are independent optional narrowings; a row must
 * meet every one that is set.
 */
export type AnalyticsRange = {
  from: Date; // inclusive
  to: Date; // exclusive
  locationId?: string;
  screenId?: string;
  mediaAssetId?: string;
};

/** A report over every play kept takes longer than a transaction's usual 5 seconds. */
export const REPORT_TRANSACTION = { timeout: 60_000 };

/** Further than any time zone is from UTC, so the index can narrow the rows first. */
const MARGIN_MS = 24 * 60 * 60_000;

/** Read once: the view reads every time zone file each time it is asked. */
let zoneNames: Promise<string[]> | undefined;

function knownZones(tx: TenantTransactionClient): Promise<string[]> {
  zoneNames ??= Promise.resolve(tx.$queryRaw<{ name: string }[]>`SELECT name FROM pg_timezone_names`)
    .then((rows) => rows.map((row) => row.name))
    .catch((error: unknown) => {
      zoneNames = undefined;
      throw error;
    });
  return zoneNames;
}

/** A day as Postgres reads a local time, with no zone of its own. */
const local = (date: Date) => date.toISOString().slice(0, 23);

/**
 * The joins, the filter and the local time shared by every `PlaybackEvent` read.
 *
 * `PlaybackEvent` is aliased `e`, `Screen` `s` and `Location` `l`; callers write
 * `FROM "PlaybackEvent" e ${joinSql} WHERE ${whereSql}`. A removed screen or
 * location is joined like any other, because what it played stays in the
 * reports. `l.zone` is the location's time zone, or UTC where it has none that
 * the database knows.
 *
 * The first condition is an explicit `e."organizationId" = ${orgId}` predicate.
 * RLS still filters every row as a backstop, but its policy is an `OR` that
 * Postgres cannot use as an index condition, so without this bound predicate the
 * aggregate reads seq-scan the whole multi-tenant table. Every dynamic value is
 * a bound parameter.
 */
export async function playbackEventRawFilter(
  tx: TenantTransactionClient,
  orgId: string,
  range: AnalyticsRange,
): Promise<{
  joinSql: Prisma.Sql;
  whereSql: Prisma.Sql;
  localTime: Prisma.Sql;
}> {
  const zones = await knownZones(tx);
  const localTime = Prisma.sql`(e."airedAt" AT TIME ZONE l.zone)`;
  const joinSql = Prisma.sql`
    JOIN "Screen" s ON s.id = e."screenId"
    JOIN (
      SELECT place.id, place.name,
        CASE WHEN place."timeZone" = ANY(${zones}) THEN place."timeZone" ELSE 'UTC' END AS zone
      FROM "Location" place
      WHERE place."organizationId" = ${orgId}
      -- Keeps the zone worked out once per location, not once per play.
      OFFSET 0
    ) l ON l.id = s."locationId"`;
  const conditions: Prisma.Sql[] = [
    Prisma.sql`e."organizationId" = ${orgId}`,
    Prisma.sql`e."airedAt" >= ${new Date(range.from.getTime() - MARGIN_MS)}`,
    Prisma.sql`e."airedAt" < ${new Date(range.to.getTime() + MARGIN_MS)}`,
    Prisma.sql`${localTime} >= ${local(range.from)}::timestamp`,
    Prisma.sql`${localTime} < ${local(range.to)}::timestamp`,
  ];
  if (range.screenId) conditions.push(Prisma.sql`e."screenId" = ${range.screenId}`);
  if (range.locationId) conditions.push(Prisma.sql`s."locationId" = ${range.locationId}`);
  if (range.mediaAssetId) conditions.push(Prisma.sql`e."mediaAssetId" = ${range.mediaAssetId}`);

  return { joinSql, whereSql: Prisma.join(conditions, " AND "), localTime };
}
