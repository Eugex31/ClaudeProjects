import Link from "next/link";
import { formatDistance, formatDistanceToNow } from "date-fns";

import { reportRange } from "@/lib/analytics/range";
import { needsAttention } from "@/lib/platform/attention";
import { OUTAGE_COLUMNS, PI_COLUMNS, PI_STATUSES } from "@/lib/platform/export-columns";
import { exportChoices, latestDayAnywhere } from "@/lib/platform/exports";
import { fleetDashboard } from "@/lib/platform/fleet-dashboard";
import { ExportChoice } from "@/components/app/export-controls";
import { ExportDialog } from "@/components/app/export-dialog";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { PageHeader } from "@/components/app/page-header";
import { StatTile } from "@/components/app/stat-tile";
import { Input } from "@/components/ui/input";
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

/** The state of the fleet at a glance: what to fix, what is down and what was. */
export default async function AdminDashboardPage() {
  const { online, offline, down, inStock, downNow, outages } = await fleetDashboard();
  const { fromDay, toDay } = reportRange(null, null, await latestDayAnywhere());
  const { organizations, pis } = await exportChoices();
  const attention = await needsAttention();
  const organization = (
    <ExportChoice
      label="Organization"
      name="organization"
      all="All organizations"
      options={organizations.map(({ id, name }) => ({ value: id, text: name }))}
    />
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="A Pi is down when it is silent for 10 minutes within its working hours."
        actions={
          <ExportDialog label="Export Pis" action="/api/admin/export/devices" columns={PI_COLUMNS}>
            {organization}
            <ExportChoice
              label="Status"
              name="status"
              all="All statuses"
              options={PI_STATUSES.map((status) => ({ value: status, text: status }))}
            />
          </ExportDialog>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Online" value={online} />
        <StatTile label="Offline" value={offline} hint="Silent, not counted as down" />
        <StatTile label="Down" value={down} tone={down > 0 ? "danger" : "default"} />
        <StatTile label="In stock" value={inStock} />
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-ink">
          {attention.length === 0 ? "Needs attention" : `Needs attention (${attention.length})`}
        </h2>
        {attention.length === 0 ? (
          <p className="text-sm text-body">Nothing needs attention.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Problem</TableHead>
                <TableHead>Pi</TableHead>
                <TableHead>Organization</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>What to do</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attention.map((row) => (
                <TableRow key={`${row.deviceId} ${row.problem}`}>
                  <TableCell className="font-medium text-ink">{row.problem}</TableCell>
                  <TableCell>
                    <PiLink id={row.deviceId} name={row.name} />
                  </TableCell>
                  <TableCell>{row.customer ?? "In stock"}</TableCell>
                  <TableCell>{row.location}</TableCell>
                  <TableCell>{row.fix}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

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
        <ExportDialog
          label="Export outages"
          action="/api/admin/export/outages"
          columns={OUTAGE_COLUMNS}
        >
          <label className="flex flex-col gap-1 text-sm text-body">
            From
            <Input type="date" name="from" defaultValue={fromDay} required />
          </label>
          <label className="flex flex-col gap-1 text-sm text-body">
            To
            <Input type="date" name="to" defaultValue={toDay} required />
          </label>
          {organization}
          <ExportChoice
            label="Pi"
            name="pi"
            all="All Pis"
            options={pis.map(({ id, name }) => ({ value: id, text: name }))}
          />
        </ExportDialog>
      </section>
      <AutoRefresh />
    </div>
  );
}
