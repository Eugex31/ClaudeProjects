import { requireRole } from "@/lib/auth/context";
import { PageHeader } from "@/components/app/page-header";
import { StatTile } from "@/components/app/stat-tile";
import { AnalyticsFilters } from "@/components/app/analytics/analytics-filters";
import { PlaysByDayChart } from "@/components/app/analytics/plays-by-day-chart";
import { ContentPerformanceTable } from "@/components/app/analytics/content-performance-table";
import { ProofOfPlayTable } from "@/components/app/analytics/proof-of-play-table";
import { getPlaybackSummary } from "@/lib/analytics/summary";
import { getContentPerformance, getPlayedContent } from "@/lib/analytics/content";
import {
  getCampaignProofOfPlay,
  getCanvasProofOfPlay,
  getScheduleProofOfPlay,
} from "@/lib/analytics/proof-of-play";
import { latestDay, reportRange } from "@/lib/analytics/range";
import { playMinutes } from "@/lib/analytics/shape";
import type { AnalyticsRange } from "@/lib/analytics/types";
import { ExportLink } from "@/components/app/export-controls";

export const metadata = { title: "Analytics" };

/**
 * Analytics (proof-of-play) for the active organization. `requireRole` gates on
 * `analytics.view` and scopes `ctx.db` and `ctx.organizationId`. The range comes
 * from `?from` / `?to` (see `reportRange`), with `?location` /
 * `?screen` / `?content` as optional narrowings. The report reads run together, then the
 * summary tiles, the plays-by-day chart, and the content and proof-of-play
 * tables render from the results. When nothing played in the range only an
 * empty-state line shows. Only strings, numbers, and plain objects cross into
 * the client components; the report functions already return ISO strings for
 * every date, so no `Date` reaches a client component.
 */
export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string | string[];
    to?: string | string[];
    location?: string | string[];
    screen?: string | string[];
    content?: string | string[];
  }>;
}) {
  const ctx = await requireRole("analytics.view");
  const params = await searchParams;

  // A repeated query key (`?location=a&location=b`) arrives as `string[]` at
  // runtime; take the first value so every downstream read is a plain string.
  const one = (v: string | string[] | undefined): string | undefined =>
    Array.isArray(v) ? v[0] : v;
  const fromParam = one(params.from);
  const toParam = one(params.to);
  const locationParam = one(params.location);
  const screenParam = one(params.screen);
  const contentParam = one(params.content);

  const [screens, locations] = await Promise.all([
    ctx.db.screen.findMany({
      select: {
        id: true,
        name: true,
        location: { select: { id: true, name: true } },
      },
      orderBy: [{ location: { name: "asc" } }, { name: "asc" }],
    }),
    ctx.db.location.findMany({
      select: { id: true, name: true, timeZone: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const { from, to, fromDay, toDay } = reportRange(
    fromParam,
    toParam,
    latestDay(locations.map((location) => location.timeZone)),
  );

  const range: AnalyticsRange = {
    from,
    to,
    locationId: locationParam || undefined,
    screenId: screenParam || undefined,
    mediaAssetId: contentParam || undefined,
  };

  const [playable, summary, content, campaigns, schedule, canvases] = await Promise.all([
    getPlayedContent(ctx.organizationId, range),
    getPlaybackSummary(ctx.organizationId, range),
    getContentPerformance(ctx.organizationId, range),
    getCampaignProofOfPlay(ctx.organizationId, range),
    getScheduleProofOfPlay(ctx.organizationId, range),
    getCanvasProofOfPlay(ctx.organizationId, range),
  ]);

  const exported = new URLSearchParams({ from: fromDay, to: toDay });
  if (locationParam) exported.set("location", locationParam);
  if (screenParam) exported.set("screen", screenParam);
  if (contentParam) exported.set("content", contentParam);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Playback reported by your paired screens."
        actions={<ExportLink href={`/api/analytics/export?${exported}`} label="Export" />}
      />

      <AnalyticsFilters
        from={fromDay}
        to={toDay}
        screens={screens}
        locations={locations}
        content={playable}
        selectedLocation={locationParam}
        selectedScreen={screenParam}
        selectedContent={contentParam}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Media plays" value={summary.totalPlays} />
        <StatTile label="Media minutes" value={playMinutes(summary.totalPlaySeconds)} />
        <StatTile
          label="Screens reporting"
          value={`${summary.reportingScreens} of ${screens.length}`}
        />
        <StatTile label="Distinct assets" value={summary.distinctAssets} />
      </div>

      {summary.totalPlays === 0 && canvases.length === 0 ? (
        <p className="text-sm text-body">
          {locationParam || screenParam || contentParam
            ? "Nothing played for these filters in this range."
            : "No playback reported for this range. Paired players report airings once they are running."}
        </p>
      ) : (
        <div className="space-y-8">
          <PlaysByDayChart byDay={content.byDay} />

          <section className="space-y-3">
            <h2 className="text-lg font-medium text-ink">Content performance</h2>
            <ContentPerformanceTable rows={content.rows} />
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-medium text-ink">Proof of play</h2>
            <ProofOfPlayTable
              title="Campaigns"
              kind="campaign"
              rows={campaigns}
            />
            <ProofOfPlayTable
              title="Schedule rules"
              kind="schedule"
              rows={schedule}
            />
            <ProofOfPlayTable
              title="Canvases"
              kind="canvas"
              rows={canvases}
            />
          </section>
        </div>
      )}
    </div>
  );
}
