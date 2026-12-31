import { MapPin } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { can } from "@/lib/rbac/can";
import { lookupPlace } from "@/lib/places";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/empty-state";
import { LocationForm } from "@/components/app/location-form";
import { parseWeek } from "@/lib/hours/week";

import { LocationsTable, type LocationRow } from "./locations-table";

export const metadata = { title: "Locations" };

/** The place a location's weather is for, or why it has none. */
function weatherOf({
  matchedPlace,
  city,
  region,
  countryCode,
}: {
  matchedPlace: string | null;
  city: string | null;
  region: string | null;
  countryCode: string | null;
}): string {
  if (matchedPlace) return matchedPlace;
  if (!city || !region) return "No weather: add a city and state";
  // A row saved before matching, or imported, is not looked up until a screen
  // there asks for weather.
  const inUs = countryCode === null || countryCode === "US";
  const match = inUs ? lookupPlace(city, region) : null;
  return match?.label ?? `No weather: ${city}, ${region} was not found. Try a nearby city`;
}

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
    include: {
      parent: { select: { name: true } },
      _count: { select: { screens: true } },
    },
  });

  const rows: LocationRow[] = locations.map((location) => ({
    id: location.id,
    name: location.name,
    parentName: location.parent?.name ?? "None",
    timeZone: location.timeZone,
    screens: location._count.screens,
    weather: weatherOf(location),
    values: {
      id: location.id,
      name: location.name,
      parentId: location.parentId,
      addressLine1: location.addressLine1,
      postalCode: location.postalCode,
      city: location.city,
      region: location.region,
      countryCode: location.countryCode,
      timeZone: location.timeZone,
      locale: location.locale,
      hours: parseWeek(location.hours),
    },
  }));

  const parents = locations.map((location) => ({
    id: location.id,
    name: location.name,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Locations"
        description="Group your screens by site so schedules and reporting follow the physical layout of your network."
        actions={<LocationForm parents={parents} />}
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No locations yet"
          description="Add your first location to group your screens by site."
          action={<LocationForm parents={parents} />}
        />
      ) : (
        <LocationsTable
          rows={rows}
          parents={parents}
          canEdit={can(ctx.actor, "location.update")}
        />
      )}
    </div>
  );
}
