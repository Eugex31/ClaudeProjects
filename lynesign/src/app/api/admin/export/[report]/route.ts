import { csvResponse } from "@/lib/csv";
import {
  deviceReport,
  networkReport,
  outageReport,
  sponsorReport,
  type Report,
} from "@/lib/platform/exports";

const REPORTS: Record<string, (from: string | null, to: string | null) => Promise<Report>> = {
  devices: () => deviceReport(),
  outages: outageReport,
  sponsors: sponsorReport,
  network: networkReport,
};

/**
 * `GET /api/admin/export/{devices|outages|sponsors|network}?from&to` -- the team's CSV
 * reports. Each report checks who is asking before it reads anything.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ report: string }> },
): Promise<Response> {
  const { report } = await context.params;
  if (!Object.hasOwn(REPORTS, report)) return new Response("Not found", { status: 404 });

  const query = new URL(request.url).searchParams;
  const { filename, headers, rows } = await REPORTS[report](query.get("from"), query.get("to"));
  return csvResponse(filename, headers, rows);
}
