import { csvResponse } from "@/lib/csv";
import {
  chooseColumns,
  deviceReport,
  networkReport,
  outageReport,
  sponsorReport,
  type Report,
} from "@/lib/platform/exports";

type Asked = (query: URLSearchParams) => Promise<Report>;

const REPORTS: Record<string, Asked> = {
  devices: (query) =>
    deviceReport({ organizationId: query.get("organization"), status: query.get("status") }),
  outages: (query) =>
    outageReport(query.get("from"), query.get("to"), {
      organizationId: query.get("organization"),
      deviceId: query.get("pi"),
    }),
  sponsors: (query) => sponsorReport(query.get("from"), query.get("to")),
  network: (query) => networkReport(query.get("from"), query.get("to"), query.get("campaign")),
};

/**
 * `GET /api/admin/export/{devices|outages|sponsors|network}?from&to` -- the team's CSV
 * reports. `network` takes `campaign` too; `devices` takes `organization` and
 * `status`, and `outages` takes `organization` and `pi`. Any of them keeps only
 * the `column`s named. Each report checks who is asking before it reads anything.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ report: string }> },
): Promise<Response> {
  const { report } = await context.params;
  if (!Object.hasOwn(REPORTS, report)) return new Response("Not found", { status: 404 });

  const query = new URL(request.url).searchParams;
  const { filename, headers, rows } = chooseColumns(
    await REPORTS[report](query),
    query.getAll("column"),
  );
  return csvResponse(filename, headers, rows);
}
