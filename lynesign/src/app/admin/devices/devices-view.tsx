"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Cpu, Plus } from "lucide-react";

import { cancelLicenseCodeAction, createLicenseCodeAction } from "@/app/admin/devices/actions";
import { Refusal } from "@/app/admin/devices/refusal";
import { DeviceStatus } from "@/app/admin/devices/status";
import { NO_CHOICE, TargetFields, targetOf } from "@/app/admin/devices/target-fields";
import type { DeviceRow, TargetCustomer } from "@/lib/devices/types";
import { formatRam } from "@/lib/format";
import { DEVICE_STATE_LABELS, DEVICE_STATES } from "@/lib/validation/devices";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { Heading } from "@/components/app/heading";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/** A row as the server words it. */
export type DeviceListRow = DeviceRow & { lastSeen: string };

/** The value of a filter that is not set, which is no row's id. */
const ALL = "all";

export type ChosenFilters = { organizationId?: string; status?: string; version?: string };

function Filter({
  id,
  label,
  value,
  all,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string | undefined;
  all: string;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value ?? ALL}
        onValueChange={(next) => onChange(next === ALL ? undefined : next)}
      >
        <SelectTrigger id={id} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{all}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Customer, status and version, kept in the address so the server does the filtering. */
export function DeviceFilters({
  customers,
  versions,
  chosen,
}: {
  customers: { id: string; name: string }[];
  versions: string[];
  chosen: ChosenFilters;
}) {
  const router = useRouter();

  function choose(patch: ChosenFilters) {
    const { organizationId, status, version } = { ...chosen, ...patch };
    const query = new URLSearchParams();
    if (organizationId) query.set("customer", organizationId);
    if (status) query.set("status", status);
    if (version) query.set("version", version);
    router.push(query.size ? `/admin/devices?${query}` : "/admin/devices");
  }

  return (
    <div className="flex flex-wrap gap-4">
      <Filter
        id="filter-customer"
        label="Customer"
        value={chosen.organizationId}
        all="All customers"
        options={customers.map((c) => ({ value: c.id, label: c.name }))}
        onChange={(organizationId) => choose({ organizationId })}
      />
      <Filter
        id="filter-status"
        label="Status"
        value={chosen.status}
        all="Any status"
        options={DEVICE_STATES.map((state) => ({ value: state, label: DEVICE_STATE_LABELS[state] }))}
        onChange={(status) => choose({ status })}
      />
      <Filter
        id="filter-version"
        label="Version"
        value={chosen.version}
        all="All versions"
        options={versions.map((version) => ({ value: version, label: version }))}
        onChange={(version) => choose({ version })}
      />
    </div>
  );
}

export function DeviceTable({ rows }: { rows: DeviceListRow[] }) {
  return (
    <DataTable
      rows={rows}
      pageSize={25}
      emptyState={
        <EmptyState
          icon={Cpu}
          title="No Pis here"
          description="A Pi is listed once it has used a license code, if it matches the filters."
        />
      }
      columns={[
        {
          key: "serial",
          header: "Serial",
          sortable: true,
          render: (row) => (
            <Link
              href={`/admin/devices/${row.id}`}
              className="font-medium text-navy underline-offset-4 hover:underline"
            >
              {row.serial}
            </Link>
          ),
        },
        { key: "tag", header: "Tag", sortable: true },
        { key: "customer", header: "Customer", sortable: true },
        { key: "location", header: "Location", sortable: true },
        { key: "screen", header: "Screen", sortable: true },
        { key: "playerVersion", header: "Player version", sortable: true },
        {
          key: "memoryBytes",
          header: "RAM",
          sortable: true,
          render: (row) => formatRam(row.memoryBytes),
        },
        // Sorted by the time, shown in words.
        { key: "lastSeenAt", header: "Last seen", sortable: true, render: (row) => row.lastSeen },
        {
          key: "state",
          header: "Status",
          sortable: true,
          render: (row) => <DeviceStatus state={row.state} asleep={row.asleep} />,
        },
      ]}
    />
  );
}

/** The form, then the code it made. Mounted each time the dialog opens. */
function LicenseCodeForm({
  customers,
  code,
  onCode,
}: {
  customers: TargetCustomer[];
  code: string | null;
  onCode: (code: string) => void;
}) {
  const [choice, setChoice] = React.useState(NO_CHOICE);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = targetOf(choice);
    if ("error" in chosen) {
      setError(chosen.error);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await createLicenseCodeAction(chosen.target);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      onCode(result.code);
    });
  }

  if (code) {
    return (
      <div className="space-y-4">
        <p className="rounded-lg border border-input p-3 text-center font-mono text-2xl select-all">
          {code}
        </p>
        <p className="text-sm text-body">
          Write it down now. It is not shown again, and it works once.
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      <TargetFields
        customers={customers}
        choice={choice}
        noneLabel="No screen yet"
        onChange={setChoice}
      />
      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating" : "Create code"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * "New license code" and the dialog it opens. The code is shown only once, so
 * while it is on screen only the dialog's own buttons close it.
 */
export function LicenseCodeDialog({ customers }: { customers: TargetCustomer[] }) {
  const [code, setCode] = React.useState<string | null>(null);
  const keepCode = (event: Event) => {
    if (code) event.preventDefault();
  };

  return (
    <Dialog onOpenChange={(open) => !open && setCode(null)}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden />
          New license code
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onEscapeKeyDown={keepCode}
        onInteractOutside={keepCode}
      >
        <DialogHeader>
          <DialogTitle>New license code</DialogTitle>
          <DialogDescription>
            It is typed into a Pi on site. Choose a screen and the Pi plays it as soon as the code
            is entered; a new screen is added to the customer&apos;s account at once.
          </DialogDescription>
        </DialogHeader>
        <LicenseCodeForm customers={customers} code={code} onCode={setCode} />
      </DialogContent>
    </Dialog>
  );
}

/** An unused code as the server words it. */
export type UnusedCode = {
  id: string;
  hint: string;
  created: string;
  customer: string | null;
  location: string | null;
  screen: string | null;
};

/** The codes that can still be used, each cancelled only once confirmed. */
export function UnusedCodes({ codes }: { codes: UnusedCode[] }) {
  const [confirming, setConfirming] = React.useState<UnusedCode | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function cancel(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await cancelLicenseCodeAction(id);
      setConfirming(null);
      if (result.error) setError(result.error);
    });
  }

  if (codes.length === 0 && !error) return null;

  return (
    <section className="space-y-3">
      <Heading as="h2" lead="Unused license codes" />
      {error ? <Refusal>{error}</Refusal> : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Ends in</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead>Location</TableHead>
            <TableHead>Screen</TableHead>
            <TableHead>Made</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {codes.map((code) => (
            <TableRow key={code.id}>
              <TableCell className="font-mono">{code.hint}</TableCell>
              <TableCell>{code.customer ?? "No screen"}</TableCell>
              <TableCell>{code.location}</TableCell>
              <TableCell>{code.screen}</TableCell>
              <TableCell>{code.created}</TableCell>
              <TableCell className="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Cancel code ending ${code.hint}`}
                  onClick={() => setConfirming(code)}
                >
                  Cancel
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Cancel the code ending {confirming.hint}</DialogTitle>
              <DialogDescription>
                It can no longer be used on a Pi.
                {confirming.screen ? " The screen it was made for stays." : null}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="destructive" disabled={pending} onClick={() => cancel(confirming.id)}>
                Cancel code
              </Button>
              <DialogClose asChild>
                <Button variant="outline">Keep it</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
