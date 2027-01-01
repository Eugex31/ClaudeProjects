import { csvResponse } from "@/lib/csv";
import {
  deviceReport,
  networkReport,
  outageReport,
  sponsorReport,
  type Report,
} from "@/lib/platform/exports";

type Asked = (query: URLSearchParams) => Promise<Report>;

const REPORTS: Record<string, Asked> = {
  devices: () => deviceReport(),
  outages: (query) => outageReport(query.get("from"), query.get("to")),
  sponsors: (query) => sponsorReport(query.get("from"), query.get("to")),
  network: (query) => networkReport(query.get("from"), query.get("to"), query.get("campaign")),
};

/**
 * `GET /api/admin/export/{devices|outages|sponsors|network}?from&to` -- the team's CSV
 * reports; `network` takes `campaign` too. Each report checks who is asking
 * before it reads anything.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ report: string }> },
): Promise<Response> {
  const { report } = await context.params;
  if (!Object.hasOwn(REPORTS, report)) return new Response("Not found", { status: 404 });

  const { filename, headers, rows } = await REPORTS[report](new URL(request.url).searchParams);
  return csvResponse(filename, headers, rows);
}
