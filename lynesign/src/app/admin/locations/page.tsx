import { MapPin } from "lucide-react";

import { listAdminLocations } from "@/lib/platform/map";
import { EmptyState } from "@/components/app/empty-state";
import { LocationsTable } from "@/components/app/locations-table";
import { PageHeader } from "@/components/app/page-header";

export const metadata = { title: "Locations" };

/** Every organization's locations and where they are. */
export default async function AdminLocationsPage() {
  const rows = await listAdminLocations();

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
        <LocationsTable rows={rows} />
      )}
    </div>
  );
}
