import Link from "next/link";
import { formatDistance, formatDistanceToNow } from "date-fns";

import { reportRange } from "@/lib/analytics/range";
import { latestDayAnywhere } from "@/lib/platform/exports";
import { fleetDashboard } from "@/lib/platform/fleet-dashboard";
import { ExportForm, ExportLink } from "@/components/app/export-controls";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { StatTile } from "@/components/app/stat-tile";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const metadata = { title: "Dashboard" };

const PiLink = ({ id, name }: { id: string; name: string }) => (
  <Link
    href={`/admin/devices/${id}`}
    className="font-medium text-navy underline-offset-4 hover:underline"
  >
    {name}
  </Link>
);

/** The state of the fleet at a glance: what is down and what was. */
export default async function AdminDashboardPage() {
  const { online, offline, down, inStock, downNow, outages } = await fleetDashboard();
  const { fromDay, toDay } = reportRange(null, null, await latestDayAnywhere());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="A Pi is down when it is silent for 10 minutes within its working hours."
        actions={<ExportLink href="/api/admin/export/devices" label="Export Pis" />}
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Online" value={online} />
        <StatTile label="Offline" value={offline} hint="Silent, not counted as down" />
        <StatTile label="Down" value={down} tone={down > 0 ? "danger" : "default"} />
        <StatTile label="In stock" value={inStock} />
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-ink">Down now</h2>
        {downNow.length === 0 ? (
          <p className="text-sm text-body">Nothing is down.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pi</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Screen</TableHead>
                <TableHead>Last heard from</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {downNow.map((pi) => (
                <TableRow key={pi.deviceId}>
                  <TableCell>
                    <PiLink id={pi.deviceId} name={pi.name} />
                  </TableCell>
                  <TableCell>{pi.customer}</TableCell>
                  <TableCell>{pi.location}</TableCell>
                  <TableCell>{pi.screen}</TableCell>
                  <TableCell>{formatDistanceToNow(pi.since, { addSuffix: true })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-ink">Outages in the last 7 days</h2>
        {outages.length === 0 ? (
          <p className="text-sm text-body">No outages recorded.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pi</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Screen</TableHead>
                <TableHead>Went down</TableHead>
                <TableHead>Lasted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {outages.map((outage) => (
                <TableRow key={outage.id}>
                  <TableCell>
                    <PiLink id={outage.deviceId} name={outage.name} />
                  </TableCell>
                  <TableCell>{outage.customer}</TableCell>
                  <TableCell>{outage.location}</TableCell>
                  <TableCell>{outage.screen}</TableCell>
                  <TableCell>{formatDistanceToNow(outage.startedAt, { addSuffix: true })}</TableCell>
                  <TableCell>
                    {outage.endedAt
                      ? formatDistance(outage.startedAt, outage.endedAt)
                      : "Not back yet"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <ExportForm
          action="/api/admin/export/outages"
          label="Export outages"
          from={fromDay}
          to={toDay}
        />
      </section>
      <AutoRefresh />
    </div>
  );
}
