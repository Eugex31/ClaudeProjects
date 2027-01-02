import { notFound } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import type { DeviceDetail, DeviceReport } from "@/lib/devices/types";
import { formatBytes, formatRam } from "@/lib/format";
import { hoursLabel } from "@/lib/hours/week";
import { deviceDetail, listTargets } from "@/lib/platform/devices";
import { platformCan } from "@/lib/platform/permissions";
import { listReleases } from "@/lib/platform/releases";
import { COMMAND_LABELS } from "@/lib/validation/devices";
import { Heading } from "@/components/app/heading";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { DetailsForm, DeviceActions, DeviceHours } from "@/app/admin/devices/[id]/device-view";
import { DeviceStatus } from "@/app/admin/devices/status";

export const metadata = { title: "Device" };

const NETWORKS = { ethernet: "Network cable", wifi: "Wi-Fi", none: "None" };

const ACTIONS: Record<string, string> = {
  "device.enrol": "Enrolled",
  "device.assign": "Assigned to a screen",
  "device.unassign": "Unassigned",
  "device.update": "Tag or notes changed",
  "device.hours": "Working hours changed",
  "device.retire": "Retired",
};

/**
 * The bits of `vcgencmd get_throttled`: what is so now, and 16 places up what has
 * been so since the Pi started. A Pi short of power also slows itself down, so
 * slowing counts as heat only when the power is good.
 */
function flags(throttled: number | null): { lowPower: string; overheating: string } {
  if (throttled === null) return { lowPower: "Unknown", overheating: "Unknown" };
  const lowPower = (bits: number) => (bits & 0x1) !== 0;
  const hot = (bits: number) => (bits & 0x8) !== 0 || (!lowPower(bits) && (bits & 0x6) !== 0);
  const worded = (is: (bits: number) => boolean) =>
    is(throttled) ? "Yes, now" : is(throttled >>> 16) ? "Since it started" : "No";
  return { lowPower: worded(lowPower), overheating: worded(hot) };
}

function uptime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return `${days} d ${hours} h ${minutes % 60} min`;
}

function reportFacts(report: DeviceReport): [string, string][] {
  const { lowPower, overheating } = flags(report.throttled);
  return [
    ["Serial number", report.serial],
    ["Model", report.model],
    ["RAM", formatRam(report.memoryBytes)],
    ["OS version", report.osVersion],
    ["Player version", report.playerVersion],
    ["Running for", uptime(report.uptimeSeconds)],
    ["Temperature", report.temperatureC === null ? "Unknown" : `${report.temperatureC} °C`],
    ["Low power", lowPower],
    ["Overheating", overheating],
    ["Free space", report.freeBytes === null ? "Unknown" : formatBytes(report.freeBytes)],
    ["Network", NETWORKS[report.network.type]],
    ["Local address", report.network.ip ?? "Unknown"],
    ...(report.failedVersion
      ? [["Rolled back release", report.failedVersion] as [string, string]]
      : []),
  ];
}

function Facts({ facts }: { facts: [string, string][] }) {
  return (
    <dl className="grid gap-4 rounded-md border border-hairline bg-surface p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt className="text-body">{label}</dt>
          <dd className="font-medium break-words text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <Heading as="h2" lead={title} />
      {children}
    </section>
  );
}

/** The TV as entered beside what the TV on the HDMI port says about itself. */
function Tvs({ entered, reported }: { entered: DeviceDetail["tv"]; reported: DeviceReport["tv"] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-ink">In the inventory</h3>
        {entered ? (
          <Facts
            facts={[
              ["Make", entered.make],
              ["Model", entered.model],
              ["Size", entered.sizeInches === null ? "Not entered" : `${entered.sizeInches} in`],
              ["Serial number", entered.serial ?? "Not entered"],
            ]}
          />
        ) : (
          <p className="text-sm text-body">No TV is linked to this Pi.</p>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-ink">Reported by the TV</h3>
        {reported ? (
          <Facts
            facts={[
              ["Make", reported.make],
              ["Model", reported.model],
              ["Resolution", `${reported.width} x ${reported.height}`],
            ]}
          />
        ) : (
          <p className="text-sm text-body">The Pi has not reported a TV.</p>
        )}
      </div>
    </div>
  );
}

/** One Pi. Anyone on the team reads it; an Owner or a Manager changes it. */
export default async function AdminDevicePage({ params }: { params: Promise<{ id: string }> }) {
  const { platformRole } = await requirePlatform("devices.view");
  const { id } = await params;
  const manage = platformCan(platformRole, "devices.manage");
  const [device, targets, releases] = await Promise.all([
    deviceDetail(id),
    manage ? listTargets() : null,
    platformCan(platformRole, "releases.publish") ? listReleases() : [],
  ]);
  if (!device) notFound();

  const { report, screen, retiredAt, lastSeenAt, pendingRelease, updateFailed } = device;
  const { needsTimeZone } = device;
  const name = device.tag ?? device.serial;
  // Sending what the Pi runs or has rolled back would do nothing.
  const installable = releases.filter(
    ({ version }) => version !== report?.playerVersion && version !== report?.failedVersion,
  );

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <PageHeader
          title={name}
          description={
            retiredAt
              ? `Retired on ${format(retiredAt, "d MMM yyyy")}.`
              : lastSeenAt
                ? `Last seen ${formatDistanceToNow(lastSeenAt, { addSuffix: true })}.`
                : "It has not checked in yet."
          }
          actions={
            <div className="flex gap-2">
              {pendingRelease ? (
                <Badge variant="secondary">Release {pendingRelease} pending</Badge>
              ) : null}
              {updateFailed ? <Badge variant="destructive">Update failed</Badge> : null}
              <DeviceStatus state={device.state} asleep={device.asleep} />
            </div>
          }
        />
        {needsTimeZone ? (
          <p className="text-sm text-body">Set the location&apos;s time zone, or use Install now</p>
        ) : null}
        {targets && !retiredAt ? (
          <DeviceActions
            id={device.id}
            name={name}
            hasScreen={screen !== null}
            customers={targets}
            releases={installable.map(({ id, version }) => ({ id, version }))}
          />
        ) : null}
      </div>

      <Section title="Assignment">
        {screen ? (
          <div className="space-y-3">
            <Facts
              facts={[
                ["Customer", screen.customer],
                ["Location", screen.location],
                ["Screen", screen.name],
                ["Working hours", hoursLabel(screen.hours)],
              ]}
            />
            {manage ? (
              <DeviceHours
                id={device.id}
                screenId={screen.id}
                screenName={screen.name}
                hours={screen.hours}
              />
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-body">
            {retiredAt ? "No screen. This Pi is retired." : "No screen. This Pi is in stock."}
          </p>
        )}
      </Section>

      <Section title="Latest report">
        {report ? (
          <Facts facts={reportFacts(report)} />
        ) : (
          <p className="text-sm text-body">This Pi has not reported yet.</p>
        )}
      </Section>

      <Section title="TV">
        <Tvs entered={device.tv} reported={report?.tv ?? null} />
      </Section>

      <Section title="Tag and notes">
        {manage ? (
          <DetailsForm
            key={`${device.tag}\n${device.notes}`}
            id={device.id}
            tag={device.tag ?? ""}
            notes={device.notes ?? ""}
          />
        ) : (
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-body">Tag</dt>
              <dd className="font-medium text-ink">{device.tag ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-body">Notes</dt>
              <dd className="max-w-prose whitespace-pre-wrap text-ink">{device.notes ?? "None"}</dd>
            </div>
          </dl>
        )}
      </Section>

      <Section title="History">
        {device.history.length === 0 ? (
          <p className="text-sm text-body">Nothing recorded yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>What</TableHead>
                <TableHead>Who</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {device.history.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>{format(entry.at, "d MMM yyyy, HH:mm")}</TableCell>
                  <TableCell>
                    {entry.command
                      ? `${COMMAND_LABELS[entry.command]} asked for`
                      : entry.action === "device.release"
                        ? `Release ${entry.version} sent`
                        : (ACTIONS[entry.action] ?? entry.action)}
                  </TableCell>
                  <TableCell>{entry.by}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      <AutoRefresh />
    </div>
  );
}
