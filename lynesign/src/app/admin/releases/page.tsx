import { format } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import { formatBytes } from "@/lib/format";
import { listDevices } from "@/lib/platform/devices";
import { platformCan } from "@/lib/platform/permissions";
import { listReleases } from "@/lib/platform/releases";
import { PageHeader } from "@/components/app/page-header";
import { ReleaseTable, UploadRelease } from "@/app/admin/releases/releases-view";

export const metadata = { title: "Releases" };

/** The player releases. Anyone on the team reads them; only an Owner publishes and sends. */
export default async function AdminReleasesPage() {
  const { platformRole } = await requirePlatform("devices.view");
  const publish = platformCan(platformRole, "releases.publish");
  const [releases, devices] = await Promise.all([listReleases(), publish ? listDevices() : null]);
  const pis =
    devices
      ?.filter((device) => device.state !== "retired")
      .map((device) => ({
        id: device.id,
        label: device.tag ?? device.serial,
        detail: [device.customer ?? "In stock", device.playerVersion].filter(Boolean).join(", "),
      })) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Releases"
        description="Versions of the player, signed by LyneSign. Send one to a few Pis first, then to all."
        actions={publish ? <UploadRelease /> : null}
      />
      <ReleaseTable
        releases={releases.map(({ id, version, sizeBytes, createdAt }) => ({
          id,
          version,
          size: formatBytes(sizeBytes),
          published: format(createdAt, "d MMM yyyy"),
        }))}
        pis={pis}
      />
    </div>
  );
}
