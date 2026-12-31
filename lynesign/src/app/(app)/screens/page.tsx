import { Monitor } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { can } from "@/lib/rbac/can";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/empty-state";
import { ScreenForm } from "@/components/app/screen-form";
import { ScreensTable } from "@/app/(app)/screens/screens-table";
import { loadScreens } from "@/lib/screens/rows";

export const metadata = { title: "Screens" };

/**
 * Screens list for the active organization. Reads through the tenant facade, so
 * every row is scoped to the caller's org. Content managers and up get an "Add
 * screen" dialog; the plan's screen ceiling is enforced server-side by the
 * create action.
 */
export default async function ScreensPage() {
  const ctx = await requireOrg();

  const [rows, locations, playlists] = await Promise.all([
    loadScreens(ctx.db),
    ctx.db.location.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ctx.db.playlist.findMany({
      where: { archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const add = (
    <ScreenForm
      locations={locations}
      playlists={playlists}
      canAssignPlaylist={can(ctx.actor, "playlist.assign")}
    />
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Screens"
        description="Every display on your network. Add a screen to get a pairing code, then enter it on the device to bring it online."
        actions={add}
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={Monitor}
          title="No screens yet"
          description="Add your first screen to start showing content."
          action={add}
        />
      ) : (
        <ScreensTable rows={rows} />
      )}
      <AutoRefresh />
    </div>
  );
}
