import Link from "next/link";
import { Map as MapIcon } from "lucide-react";

import { requireOrg } from "@/lib/auth/context";
import { listOrgMapLocations } from "@/lib/map/locations";
import { EmptyState } from "@/components/app/empty-state";
import { LocationViews } from "@/components/app/location-views";
import { MapView } from "@/components/app/map-view";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Locations map" };

/** Where the organization's screens are and whether they are online. */
export default async function MapPage() {
  const ctx = await requireOrg();
  const locations = await listOrgMapLocations(ctx.db);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Locations"
        description="Your locations, and whether their screens are online now."
      />
      <LocationViews base="/locations" current="map" />
      {locations.length === 0 ? (
        <EmptyState
          icon={MapIcon}
          title="No locations yet"
          description="Add a location with its ZIP code to see it here."
          action={
            <Button asChild>
              <Link href="/locations">Go to Locations</Link>
            </Button>
          }
        />
      ) : (
        <MapView locations={locations} />
      )}
    </div>
  );
}
