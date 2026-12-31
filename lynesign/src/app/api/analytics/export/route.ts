import { NextResponse } from "next/server";

import { getPlaysExport } from "@/lib/analytics/export";
import { latestDay, reportRange } from "@/lib/analytics/range";
import { requireApiRole } from "@/lib/auth/context";
import { csvResponse } from "@/lib/csv";
import { toProblem } from "@/lib/errors";

/**
 * `GET /api/analytics/export?from&to&location&screen` -- the plays of what
 * Analytics shows, as a CSV file. For anyone who may see Analytics, and only of
 * their own organization.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const auth = await requireApiRole("analytics.view");
    const query = new URL(request.url).searchParams;
    const places = await auth.db.location.findMany({ select: { timeZone: true } });
    const { from, to, fromDay, toDay } = reportRange(
      query.get("from"),
      query.get("to"),
      latestDay(places.map((place) => place.timeZone)),
    );

    const rows = await getPlaysExport(auth.organizationId, {
      from,
      to,
      locationId: query.get("location") || undefined,
      screenId: query.get("screen") || undefined,
    });

    return csvResponse(
      `lynesign-plays-${fromDay}-to-${toDay}.csv`,
      ["Date", "Location", "Screen", "Media", "Played from", "Plays", "Minutes"],
      rows.map((row) => [
        row.date,
        row.location,
        row.screen,
        row.media,
        row.playedFrom,
        row.plays,
        Math.round(row.seconds / 6) / 10,
      ]),
    );
  } catch (err) {
    const problem = toProblem(err);
    return NextResponse.json(problem.body, { status: problem.status });
  }
}
