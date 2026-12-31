import { listMapLocations } from "@/lib/platform/map";
import { LocationViews } from "@/components/app/location-views";
import { MapView } from "@/components/app/map-view";
import { PageHeader } from "@/components/app/page-header";

export const metadata = { title: "Locations map" };

/** Where every customer's screens are and whether they are online. */
export default async function AdminMapPage() {
  const locations = await listMapLocations();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Locations"
        description="Every customer's locations, and whether their screens are online now."
      />
      <LocationViews base="/admin/locations" current="map" />
      <MapView locations={locations} />
    </div>
  );
}
