import { format, parseISO } from "date-fns";

import { reportRange } from "@/lib/analytics/range";
import { requirePlatform } from "@/lib/auth/context";
import { latestDayAnywhere } from "@/lib/platform/exports";
import { breakSettings, listSponsors, sponsorCounts } from "@/lib/platform/sponsors";
import { storage } from "@/lib/storage";
import { ExportForm } from "@/components/app/export-controls";
import { Heading } from "@/components/app/heading";
import { PageHeader } from "@/components/app/page-header";
import {
  BreakSettingsForm,
  SponsorDialog,
  SponsorTable,
  WeatherSwitch,
} from "@/app/admin/breaks/breaks-view";

export const metadata = { title: "Breaks" };

/** A date column comes back as midnight UTC, so the day is read from that. */
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const shown = (day: string) => format(parseISO(day), "d MMM yyyy");

/** How often breaks happen and who sponsors them. For an Owner or a Manager. */
export default async function AdminBreaksPage() {
  await requirePlatform("breaks.manage");
  const [settings, sponsors, counts] = await Promise.all([
    breakSettings(),
    listSponsors(),
    sponsorCounts(),
  ]);
  const { fromDay, toDay } = reportRange(null, null, await latestDayAnywhere());
  const rows = await Promise.all(
    sponsors.map(async ({ logoKey, startsOn, endsOn, ...sponsor }) => ({
      ...sponsor,
      bannerUrl: await storage.createDownloadUrl(logoKey, 3600),
      video: logoKey.endsWith(".mp4"),
      startsOn: dayOf(startsOn),
      endsOn: dayOf(endsOn),
      dates: `${shown(dayOf(startsOn))} to ${shown(dayOf(endsOn))}`,
      plays: counts
        .filter((c) => c.sponsorId === sponsor.id)
        .map(({ day, count }) => ({ day: shown(day), count })),
    })),
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Breaks"
        description="Screens show the local weather or a trivia question in full between their content. Set how often that happens and who sponsors it."
        actions={<SponsorDialog />}
      />

      <section className="space-y-3">
        <Heading as="h2" lead="Weather" />
        <WeatherSwitch on={settings.weather} />
      </section>

      <section className="space-y-3">
        <Heading as="h2" lead="How often" />
        <BreakSettingsForm everyMinutes={settings.everyMinutes} seconds={settings.seconds} />
      </section>

      <section className="space-y-3">
        <Heading as="h2" lead="Sponsors" />
        <SponsorTable sponsors={rows} />
        <ExportForm
          action="/api/admin/export/sponsors"
          label="Export sponsor plays"
          from={fromDay}
          to={toDay}
        />
      </section>
    </div>
  );
}
