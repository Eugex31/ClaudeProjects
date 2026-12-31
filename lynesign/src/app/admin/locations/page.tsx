import { MapPin } from "lucide-react";

import { listMapLocations } from "@/lib/platform/map";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-header";

import { AdminLocationsTable } from "./locations-table";

export const metadata = { title: "Locations" };

/** Every organization's locations and where they are. */
export default async function AdminLocationsPage() {
  const locations = await listMapLocations();
  const rows = locations
    .map((location) => ({
      id: location.id,
      customer: location.customer ?? "",
      name: location.name,
      address: location.address || "No address",
      screens: location.screens.length,
      online: location.online,
      offline: location.offline,
    }))
    .sort((a, b) => a.customer.localeCompare(b.customer) || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Locations"
        description="Every organization's locations, where they are and how many screens are online."
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No locations yet"
          description="Locations appear here as organizations add them."
        />
      ) : (
        <AdminLocationsTable rows={rows} />
      )}
    </div>
  );
}
