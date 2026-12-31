import { format, formatDistanceToNow } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import { listDevices, listLicenseCodes, listTargets } from "@/lib/platform/devices";
import { platformCan } from "@/lib/platform/permissions";
import { DEVICE_STATES } from "@/lib/validation/devices";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { StatTile } from "@/components/app/stat-tile";
import {
  DeviceFilters,
  DeviceTable,
  LicenseCodeDialog,
  UnusedCodes,
} from "@/app/admin/devices/devices-view";

export const metadata = { title: "Devices" };

/** Every Raspberry Pi LyneSign has enrolled, for anyone on the team. */
export default async function AdminDevicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { platformRole } = await requirePlatform("devices.view");
  const search = await searchParams;
  const one = (name: string) => {
    const value = search[name];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  const chosen = {
    organizationId: one("customer"),
    status: DEVICE_STATES.find((state) => state === one("status")),
    version: one("version"),
  };
  const manage = platformCan(platformRole, "devices.manage");
  const [fleet, devices, targets, codes] = await Promise.all([
    listDevices(),
    listDevices(chosen),
    manage ? listTargets() : null,
    manage ? listLicenseCodes() : [],
  ]);

  const count = (matches: (device: (typeof fleet)[number]) => boolean) =>
    fleet.filter(matches).length;
  const totals = [
    { label: "All", value: fleet.length },
    { label: "Online", value: count((d) => d.state === "online") },
    { label: "Offline", value: count((d) => d.state === "offline") },
    { label: "In stock", value: count((d) => d.state !== "retired" && d.screen === null) },
    { label: "Retired", value: count((d) => d.state === "retired") },
  ];
  const customers = new Map(
    fleet.flatMap((d) => (d.organizationId ? [[d.organizationId, d.customer ?? ""]] : [])),
  );
  const versions = [...new Set(fleet.flatMap((d) => d.playerVersion ?? []))].sort();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Devices"
        description="Every Raspberry Pi LyneSign owns: where it is, what it runs and when it was last heard from."
        actions={targets ? <LicenseCodeDialog customers={targets} /> : null}
      />

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {totals.map((total) => (
          <StatTile key={total.label} {...total} />
        ))}
      </div>

      <DeviceFilters
        customers={[...customers]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name))}
        versions={versions}
        chosen={chosen}
      />

      <DeviceTable
        rows={devices.map((device) => ({
          ...device,
          lastSeen: device.lastSeenAt
            ? formatDistanceToNow(device.lastSeenAt, { addSuffix: true })
            : "Never",
        }))}
      />

      <UnusedCodes
        codes={codes.map(({ createdAt, ...code }) => ({
          ...code,
          created: format(createdAt, "d MMM yyyy"),
        }))}
      />
      <AutoRefresh />
    </div>
  );
}
