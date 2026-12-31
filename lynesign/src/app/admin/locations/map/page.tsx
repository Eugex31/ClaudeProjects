import { listMapLocations } from "@/lib/platform/map";
import { MapView } from "@/components/app/map-view";
import { PageHeader } from "@/components/app/page-header";

export const metadata = { title: "Map" };

/** Where every customer's screens are and whether they are online. */
export default async function AdminMapPage() {
  const locations = await listMapLocations();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Map"
        description="Every customer's locations, and whether their screens are online now."
      />
      <MapView locations={locations} />
    </div>
  );
}
