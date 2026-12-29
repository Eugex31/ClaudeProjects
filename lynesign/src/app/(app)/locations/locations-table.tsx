"use client";

import { DataTable } from "@/components/app/data-table";
import {
  LocationForm,
  type LocationFormParent,
  type LocationFormValues,
} from "@/components/app/location-form";

export interface LocationRow {
  id: string;
  name: string;
  parentName: string;
  timeZone: string;
  screens: number;
  weather: string;
  values: LocationFormValues;
}

/**
 * Client wrapper for the locations list: the per-row "Edit" dialog is a `render`
 * function, which a Server Component cannot hand to the client
 * {@link DataTable}.
 */
export function LocationsTable({
  rows,
  parents,
  canEdit,
}: {
  rows: LocationRow[];
  parents: LocationFormParent[];
  canEdit: boolean;
}) {
  return (
    <DataTable<LocationRow>
      columns={[
        { key: "name", header: "Name", sortable: true },
        { key: "parentName", header: "Parent", sortable: true },
        { key: "timeZone", header: "Time zone", sortable: true },
        { key: "screens", header: "Screens", sortable: true },
        { key: "weather", header: "Weather", sortable: true },
        ...(canEdit
          ? [
              {
                key: "actions",
                header: "",
                render: (row: LocationRow) => (
                  <div className="flex justify-end">
                    <LocationForm parents={parents} location={row.values} />
                  </div>
                ),
              },
            ]
          : []),
      ]}
      rows={rows}
    />
  );
}
