"use client";

import Link from "next/link";

import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { StatusDot } from "@/components/app/status-dot";
import { nowPlayingText, type ScreenRow } from "@/lib/screens/rows";

/**
 * The screens list: what tells one screen from another and how it is doing. The
 * rest, and every change, is on the screen's own page, which the name opens.
 */
export function ScreensTable({ rows }: { rows: ScreenRow[] }) {
  const columns: DataTableColumn<ScreenRow>[] = [
    {
      key: "name",
      header: "Name",
      sortable: true,
      render: (row) => (
        <div>
          <Link href={`/screens/${row.id}`} className="font-medium text-ink hover:underline">
            {row.name}
          </Link>
          <div className="text-xs text-body">{row.piId ? `Pi ${row.piId}` : "No Pi"}</div>
        </div>
      ),
    },
    { key: "locationName", header: "Location", sortable: true },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (row) => (
        <div>
          <StatusDot status={row.status} />
          <div className="text-xs text-body">{row.lastSeen}</div>
        </div>
      ),
    },
    {
      key: "nowPlaying",
      header: "Now playing",
      render: (row) => (
        <div className="whitespace-normal">
          <div>{nowPlayingText(row)}</div>
          {row.lowSpace ? (
            <div className="text-xs text-amber-700 dark:text-amber-400">Low storage</div>
          ) : null}
        </div>
      ),
    },
  ];

  return <DataTable<ScreenRow> columns={columns} rows={rows} />;
}
