import { MapPin } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { can } from "@/lib/rbac/can";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/empty-state";
import { LocationForm } from "@/components/app/location-form";
import { LocationViews } from "@/components/app/location-views";
import { LocationsTable, type LocationRow } from "@/components/app/locations-table";
import { parseWeek } from "@/lib/hours/week";
import { SUMMARY_SCREENS, summarizeLocation } from "@/lib/locations/summary";

export const metadata = { title: "Locations" };

/**
 * Locations list for the active organization. Reads through the tenant facade,
 * so every row (and its screen count) is scoped to the caller's org. Managers
 * and up get an "Add location" dialog; the plan's location ceiling is enforced
 * server-side by the create action. Roles that may update a location get an
 * "Edit" dialog per row.
 */
export default async function LocationsPage() {
  const ctx = await requireOrg();

  const locations = await ctx.db.location.findMany({
    orderBy: { name: "asc" },
    include: { screens: SUMMARY_SCREENS },
  });

  const now = new Date();
  const canEdit = can(ctx.actor, "location.update");
  const canRemove = can(ctx.actor, "location.delete");
  const rows: LocationRow[] = locations.map((location) => ({
    ...summarizeLocation(location, now),
    canRemove,
    values: canEdit
      ? {
          id: location.id,
          name: location.name,
          addressLine1: location.addressLine1,
          postalCode: location.postalCode,
          city: location.city,
          region: location.region,
          countryCode: location.countryCode,
          timeZone: location.timeZone,
          locale: location.locale,
          hours: parseWeek(location.hours),
        }
      : undefined,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Locations"
        description="Group your screens by site so schedules and reporting follow the physical layout of your network."
        actions={<LocationForm />}
      />

      <LocationViews base="/locations" current="list" />

      {rows.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No locations yet"
          description="Add your first location to group your screens by site."
          action={<LocationForm />}
        />
      ) : (
        <LocationsTable rows={rows} />
      )}
    </div>
  );
}
