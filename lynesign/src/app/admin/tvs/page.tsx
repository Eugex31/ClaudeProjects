import { requirePlatform } from "@/lib/auth/context";
import { listDevices } from "@/lib/platform/devices";
import { platformCan } from "@/lib/platform/permissions";
import { listTvs } from "@/lib/platform/tvs";
import { PageHeader } from "@/components/app/page-header";
import { TvDialog, TvTable } from "@/app/admin/tvs/tvs-view";

export const metadata = { title: "TVs" };

/** The TVs LyneSign owns. Anyone on the team reads it; an Owner or a Manager changes it. */
export default async function AdminTvsPage() {
  const { platformRole } = await requirePlatform("devices.view");
  const [tvs, devices] = await Promise.all([
    listTvs(),
    platformCan(platformRole, "devices.manage") ? listDevices() : null,
  ]);
  const pis =
    devices?.map((device) => ({
      id: device.id,
      label: device.tag ?? device.serial,
      retired: device.state === "retired",
    })) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="TVs"
        description="Every TV LyneSign owns and the Pi it is with."
        actions={pis ? <TvDialog pis={pis} /> : null}
      />
      <TvTable tvs={tvs} pis={pis} />
    </div>
  );
}
