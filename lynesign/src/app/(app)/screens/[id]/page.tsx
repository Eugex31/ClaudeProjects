import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { platformCan } from "@/lib/platform/permissions";
import { can } from "@/lib/rbac/can";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { ScreenDetail } from "@/components/app/screens/screen-detail";
import { SUMMARY_SCREENS, summarizeLocation } from "@/lib/locations/summary";
import { loadScreens } from "@/lib/screens/rows";

export const metadata = { title: "Screen" };

export default async function ScreenPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, ctx] = await Promise.all([params, requireOrg()]);

  const [screen] = await loadScreens(ctx.db, { id });
  // Gone, or another organization's. Removing a screen from here lands here too.
  if (!screen) redirect("/screens");

  const [locations, playlists, canvases] = await Promise.all([
    ctx.db.location.findMany({ orderBy: { name: "asc" }, include: { screens: SUMMARY_SCREENS } }),
    ctx.db.playlist.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    ctx.db.canvas.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // Described as the Locations list describes them.
  const now = new Date();
  const places = locations.map((location) => {
    const { id, name, address, timeZone, hours } = summarizeLocation(location, now);
    return { id, name, address, timeZone, hours };
  });

  return (
    <div className="space-y-6">
      <Link
        href="/screens"
        className="inline-flex items-center gap-1 text-sm text-body hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4" />
        All screens
      </Link>
      <PageHeader title={screen.name} />
      <ScreenDetail
        screen={screen}
        locations={places}
        playlists={playlists}
        canvases={canvases}
        canUpdate={can(ctx.actor, "screen.update")}
        canRemove={can(ctx.actor, "screen.delete")}
        canSwitchCampaigns={
          ctx.supportVisit && platformCan(ctx.user.platformRole, "network.manage")
        }
      />
      <AutoRefresh />
    </div>
  );
}
