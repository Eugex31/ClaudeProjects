import Link from "next/link";
import { Activity, MonitorPlay } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { getDashboardData, formatBytes } from "@/lib/dashboard";
import { getPlayingToday } from "@/lib/dashboard-playing";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { LocationPie } from "@/components/app/dashboard/location-pie";
import { PlayingMosaic } from "@/components/app/dashboard/playing-mosaic";
import { EmptyState } from "@/components/app/empty-state";
import { Heading } from "@/components/app/heading";
import { PageHeader } from "@/components/app/page-header";
import { StatTile } from "@/components/app/stat-tile";
import { OnboardingChecklist } from "@/components/app/onboarding-checklist";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const metadata = { title: "Dashboard" };

/**
 * Landing route for every authenticated flow. Leads with the onboarding
 * checklist while setup is unfinished, then the headline numbers, then what the
 * screens played today and where.
 */
export default async function DashboardPage() {
  const ctx = await requireOrg();
  const [data, playing] = await Promise.all([
    getDashboardData(ctx.organizationId),
    getPlayingToday(ctx.organizationId),
  ]);

  const { onboarding, screens, locations, usage } = data;
  const setupIncomplete = Object.values(onboarding).some((done) => !done);

  const storageLimitLabel =
    usage.storage.limitBytes == null ? "Unlimited" : formatBytes(usage.storage.limitBytes);
  const storageTone =
    usage.storage.limitBytes != null &&
    usage.storage.usedBytes * BigInt(10) >= usage.storage.limitBytes * BigInt(9)
      ? "warning"
      : "default";

  return (
    <div className="space-y-6">
      {/* Screens report their plays once a minute. */}
      <AutoRefresh everyMs={60_000} />
      <PageHeader
        title="Dashboard"
        description="What is on your screens today, and where."
        actions={
          <>
            <Button asChild size="sm" variant="outline">
              <Link href="/dashboard/activity">
                <Activity aria-hidden="true" />
                Activity
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/screens">Add screen</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/locations">Add location</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/users">Invite teammate</Link>
            </Button>
          </>
        }
      />

      {setupIncomplete ? <OnboardingChecklist onboarding={onboarding} /> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          tone="brand"
          label="Screens live"
          value={`${screens.online} of ${screens.total}`}
          hint={`${screens.offline} offline`}
        />
        <StatTile label="Plays today" value={playing.totalPlays.toLocaleString("en-US")} />
        <StatTile label="Locations" value={locations} />
        <StatTile
          label="Storage used"
          value={formatBytes(usage.storage.usedBytes)}
          hint={`of ${storageLimitLabel}`}
          tone={storageTone}
        />
      </div>

      {playing.totalPlays === 0 ? (
        <Card className="px-5">
          <EmptyState
            className="px-4 py-8"
            icon={MonitorPlay}
            title="Nothing has played today yet"
            description="What your screens show appears here within a few minutes."
          />
        </Card>
      ) : (
        <>
          {playing.tiles.length > 0 ? <PlayingMosaic tiles={playing.tiles} /> : null}
          <Card className="gap-4 px-5">
            <Heading as="h2" lead="Plays by" accent="location" />
            <LocationPie byLocation={playing.byLocation} />
          </Card>
        </>
      )}
    </div>
  );
}
