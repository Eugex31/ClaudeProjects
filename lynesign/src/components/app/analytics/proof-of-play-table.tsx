import Link from "next/link";

import type { ProofRow } from "@/lib/analytics/proof-of-play";
import { secondsToHM } from "@/lib/analytics/shape";

function ymd(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

// Canvas playback is recorded once per image or video frame, so a canvas showing
// three frames at once counts three. Its count and time headers say so.
const KINDS = {
  campaign: {
    noun: "campaign",
    countHeader: "Airings",
    timeHeader: "Duration",
    href: (id: string) => `/campaigns/${id}`,
  },
  schedule: {
    noun: "schedule",
    countHeader: "Airings",
    timeHeader: "Duration",
    href: () => "/schedule",
  },
  canvas: {
    noun: "canvas",
    countHeader: "Frame plays",
    timeHeader: "Frame time",
    href: (id: string) => `/canvas/${id}`,
  },
};

/**
 * Proof-of-play rollup for one grouping (campaigns, schedule rules, or
 * canvases). Purely presentational: the rows arrive already ordered by airings
 * desc, so there is no client sort. The `kind` prop decides where each name
 * links, built here so no function has to cross the server boundary: campaigns
 * and canvases link to their detail page, schedule rules link to the schedule
 * screen.
 */
export function ProofOfPlayTable({
  title,
  kind,
  rows,
}: {
  title: string;
  kind: keyof typeof KINDS;
  rows: ProofRow[];
}) {
  const { noun, countHeader, timeHeader, href } = KINDS[kind];

  if (rows.length === 0) {
    return (
      <p className="text-sm text-body">
        No {noun} playback in this range.
      </p>
    );
  }

  return (
    <div className="w-full overflow-x-auto rounded-panel border border-hairline bg-surface">
      <table className="w-full text-sm">
        <caption className="px-4 py-2 text-left font-medium text-ink">
          {title}
        </caption>
        <thead>
          <tr className="border-b border-hairline text-left text-body">
            <th scope="col" className="px-4 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {countHeader}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {timeHeader}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Screens
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Locations
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              First aired
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Last aired
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className="border-b border-hairline last:border-0"
            >
              <td className="px-4 py-2">
                <Link
                  href={href(row.id)}
                  className="font-medium text-ink transition-colors hover:text-body"
                >
                  {row.name}
                </Link>
              </td>
              <td className="px-4 py-2 text-right tabular-nums">{row.airings}</td>
              <td className="px-4 py-2 text-right tabular-nums">
                {secondsToHM(row.playSeconds)}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {row.screensReached}
              </td>
              <td className="px-4 py-2 text-right tabular-nums">
                {row.locationsReached}
              </td>
              <td className="px-4 py-2">{ymd(row.firstAiredAt)}</td>
              <td className="px-4 py-2">{ymd(row.lastAiredAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
