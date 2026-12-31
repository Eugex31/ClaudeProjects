"use client";

import { removeLocation } from "@/app/(app)/locations/actions";
import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { LocationForm, type LocationFormValues } from "@/components/app/location-form";
import { usePageOrganizationId } from "@/components/app/page-organization";
import { RemoveButton } from "@/components/app/remove-button";
import type { LocationSummary } from "@/lib/locations/summary";

export type LocationRow = LocationSummary & {
  /** The organization, on the Admin's list. */
  customer?: string;
  /** What the Edit form starts from. A row without it cannot be edited. */
  values?: LocationFormValues;
  /** Whether it has Remove. */
  canRemove?: boolean;
};

function RemoveLocation({ row }: { row: LocationRow }) {
  const organizationId = usePageOrganizationId();
  const screens = `${row.screens} screen${row.screens === 1 ? "" : "s"}`;
  return (
    <RemoveButton
      name={row.name}
      description="It leaves every list, map, campaign and schedule. Past plays stay in Analytics."
      blocked={row.screens > 0 ? `Move or remove its ${screens} first.` : undefined}
      onRemove={() => removeLocation(organizationId, row.id)}
    />
  );
}

/**
 * The one list of locations, for an organization and for the Admin, who also
 * sees whose each is. A client component because a `render` function cannot be
 * handed to {@link DataTable} from the server.
 */
export function LocationsTable({ rows }: { rows: LocationRow[] }) {
  const columns: DataTableColumn<LocationRow>[] = [
    ...(rows.some((row) => row.customer !== undefined)
      ? [
          {
            key: "customer",
            header: "Organization",
            sortable: true,
            render: (row: LocationRow) => <span className="font-semibold">{row.customer}</span>,
          },
        ]
      : []),
    { key: "name", header: "Location", sortable: true },
    {
      key: "address",
      header: "Address",
      sortable: true,
      render: (row) => (
        <div className="min-w-48 whitespace-normal">
          {row.address}
          {row.warning ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">{row.warning}</p>
          ) : null}
        </div>
      ),
    },
    { key: "timeZone", header: "Time zone", sortable: true },
    {
      key: "hours",
      header: "Working hours",
      sortable: true,
      render: (row) => <div className="min-w-32 whitespace-normal">{row.hours}</div>,
    },
    { key: "screens", header: "Screens", sortable: true },
    { key: "online", header: "Online", sortable: true },
    { key: "offline", header: "Offline", sortable: true },
    { key: "unpaired", header: "Not paired", sortable: true },
    ...(rows.some((row) => row.values || row.canRemove)
      ? [
          {
            key: "actions",
            header: "",
            render: (row: LocationRow) => (
              <div className="flex justify-end">
                {row.values ? <LocationForm location={row.values} /> : null}
                {row.canRemove ? <RemoveLocation row={row} /> : null}
              </div>
            ),
          },
        ]
      : []),
  ];
  return <DataTable<LocationRow> columns={columns} rows={rows} />;
}
