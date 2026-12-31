"use client";

import { DataTable } from "@/components/app/data-table";

export interface AdminLocationRow {
  id: string;
  customer: string;
  name: string;
  address: string;
  screens: number;
  online: number;
  offline: number;
}

export function AdminLocationsTable({ rows }: { rows: AdminLocationRow[] }) {
  return (
    <DataTable<AdminLocationRow>
      columns={[
        { key: "customer", header: "Organization", sortable: true },
        { key: "name", header: "Location", sortable: true },
        { key: "address", header: "Address", sortable: true },
        { key: "screens", header: "Screens", sortable: true },
        { key: "online", header: "Online", sortable: true },
        { key: "offline", header: "Offline", sortable: true },
      ]}
      rows={rows}
    />
  );
}
