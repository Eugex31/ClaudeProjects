"use client";

import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { LocationForm, type LocationFormValues } from "@/components/app/location-form";
import type { LocationSummary } from "@/lib/locations/summary";

export type LocationRow = LocationSummary & {
  /** The organization, on the Admin's list. */
  customer?: string;
  /** What the Edit form starts from. A row without it cannot be edited. */
  values?: LocationFormValues;
};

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
    ...(rows.some((row) => row.values)
      ? [
          {
            key: "actions",
            header: "",
            render: (row: LocationRow) =>
              row.values ? (
                <div className="flex justify-end">
                  <LocationForm location={row.values} />
                </div>
              ) : null,
          },
        ]
      : []),
  ];
  return <DataTable<LocationRow> columns={columns} rows={rows} />;
}
