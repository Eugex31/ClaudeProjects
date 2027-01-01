import { NextResponse } from "next/server";

import { getPlaysExport } from "@/lib/analytics/export";
import { latestDay, reportRange } from "@/lib/analytics/range";
import { minutesOf } from "@/lib/analytics/shape";
import { requireApiRole } from "@/lib/auth/context";
import { csvResponse } from "@/lib/csv";
import { toProblem } from "@/lib/errors";

/**
 * `GET /api/analytics/export?from&to&location&screen&content` -- the plays of
 * what Analytics shows, as a CSV file, with a total line when it is of one piece
 * of content. For anyone who may see Analytics, and only of their own
 * organization.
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

    const content = query.get("content") || undefined;
    const rows = await getPlaysExport(auth.organizationId, {
      from,
      to,
      locationId: query.get("location") || undefined,
      screenId: query.get("screen") || undefined,
      mediaAssetId: content,
    });
    const lines = rows.map((row) => [
      row.date,
      row.location,
      row.screen,
      row.media,
      row.playedFrom,
      row.plays,
      minutesOf(row.seconds),
    ]);
    if (content) {
      const plays = rows.reduce((sum, row) => sum + row.plays, 0);
      const seconds = rows.reduce((sum, row) => sum + row.seconds, 0);
      lines.push(["Total", "", "", rows[0]?.media ?? "", "", plays, minutesOf(seconds)]);
    }

    return csvResponse(
      `lynesign-plays-${fromDay}-to-${toDay}.csv`,
      ["Date", "Location", "Screen", "Media", "Played from", "Plays", "Minutes"],
      lines,
    );
  } catch (err) {
    const problem = toProblem(err);
    return NextResponse.json(problem.body, { status: problem.status });
  }
}
