"use client";

import * as React from "react";
import type { ShownStatus } from "@/lib/screens/status";
import { toast } from "sonner";

import { setScreenBreaks, setScreenHours } from "@/app/(app)/screens/actions";
import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { usePageOrganizationId } from "@/components/app/page-organization";
import { StatusDot } from "@/components/app/status-dot";
import { Button } from "@/components/ui/button";
import { hoursLabel, type Week } from "@/lib/hours/week";
import { ScreenHoursButton } from "@/components/app/screens/screen-hours";
import { ScreenEditDialog, type ScreenPlace } from "@/components/app/screens/screen-edit-dialog";
import { ScreenContentSourceDialog } from "@/components/app/screens/screen-content-source-dialog";
import { ScreenPreviewDialog } from "@/components/app/screens/screen-preview-dialog";

export interface ScreenTableRow {
  id: string;
  name: string;
  /** The Pi on this screen, or null for none. */
  piId: string | null;
  locationId: string;
  locationName: string;
  status: ShownStatus;
  lastSeen: string;
  playlistId: string | null;
  canvasId: string | null;
  playlistName: string | null;
  canvasName: string | null;
  /** Label of what the player last reported, or null if it never has. */
  nowPlaying: string | null;
  lowSpace: boolean;
  breaksEnabled: boolean;
  /** Its own working hours, or null for those of its location. */
  hours: Week | null;
}

interface NamedRow {
  id: string;
  name: string;
}

export interface ScreensTableProps {
  rows: ScreenTableRow[];
  locations: ScreenPlace[];
  playlists: NamedRow[];
  canvases: NamedRow[];
  canUpdate: boolean;
}

/** Canvas first, to match `resolveScreenContent`, which checks the canvas tier
 * before the base playlist. The two ids are meant to be mutually exclusive; if a
 * legacy row still carries both, the label names the one the screen actually
 * plays. */
function contentSourceLabel(row: ScreenTableRow): string {
  if (row.canvasId) return `Canvas: ${row.canvasName ?? "Unknown"}`;
  if (row.playlistId) return `Playlist: ${row.playlistName ?? "Unknown"}`;
  return "None";
}

/** A report from a screen that is not online may be stale, so it says so. */
function nowPlayingText(row: ScreenTableRow): string {
  if (row.nowPlaying == null) return "Not reported";
  const current = row.status === "ONLINE" || row.status === "ASLEEP";
  return current ? row.nowPlaying : `Last reported: ${row.nowPlaying}`;
}

/**
 * Trigger plus dialog for switching one screen's content source. Kept as its own
 * component so each row owns its open state; the dialog itself lives in
 * {@link ScreenContentSourceDialog}.
 */
function ContentSourceAction({
  row,
  playlists,
  canvases,
}: {
  row: ScreenTableRow;
  playlists: NamedRow[];
  canvases: NamedRow[];
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Change
      </Button>
      <ScreenContentSourceDialog
        open={open}
        onOpenChange={setOpen}
        screen={{
          id: row.id,
          name: row.name,
          playlistId: row.playlistId,
          canvasId: row.canvasId,
        }}
        playlists={playlists}
        canvases={canvases}
      />
    </>
  );
}

/**
 * Trigger plus dialog for previewing what one screen is playing right now. Its
 * own component so each row owns its open state; `screen.view` is in the `ALL`
 * group, so this shows for every row regardless of `canUpdate`.
 */
function PreviewAction({ row }: { row: ScreenTableRow }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Preview
      </Button>
      <ScreenPreviewDialog
        open={open}
        onOpenChange={setOpen}
        screenId={row.id}
        screenName={row.name}
      />
    </>
  );
}

/**
 * "On" or "Off", pressed to switch a screen's breaks. The action revalidates the
 * page, which brings the new state back.
 */
function BreaksAction({ row }: { row: ScreenTableRow }) {
  const organizationId = usePageOrganizationId();
  const [pending, startTransition] = React.useTransition();

  function onClick() {
    startTransition(async () => {
      const result = await setScreenBreaks(organizationId, row.id, !row.breaksEnabled);
      if (result?.error) toast.error(result.error);
    });
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      aria-label={`Turn breaks ${row.breaksEnabled ? "off" : "on"} for ${row.name}`}
      onClick={onClick}
    >
      {row.breaksEnabled ? "On" : "Off"}
    </Button>
  );
}

function HoursAction({ row }: { row: ScreenTableRow }) {
  const organizationId = usePageOrganizationId();
  return (
    <ScreenHoursButton
      screenName={row.name}
      hours={row.hours}
      onSave={(field) => setScreenHours(organizationId, row.id, field)}
    />
  );
}

/**
 * Client wrapper for the screens list. The status and content-source columns'
 * `render` are functions, and a Server Component cannot hand a function across
 * the boundary to the `"use client"` {@link DataTable} -- in a production build
 * that throws "Functions cannot be passed directly to Client Components" while
 * the page's RSC payload is serialized. Declaring the columns in this client
 * module keeps the closures on the client side.
 */
export function ScreensTable({
  rows,
  locations,
  playlists,
  canvases,
  canUpdate,
}: ScreensTableProps) {
  const columns: DataTableColumn<ScreenTableRow>[] = [
    {
      key: "name",
      header: "Name",
      sortable: true,
      render: (row) => (
        <div className="flex items-center gap-1">
          <div>
            <div>{row.name}</div>
            <div className="text-xs text-body">{row.piId ? `Pi ${row.piId}` : "No Pi"}</div>
          </div>
          {canUpdate ? <ScreenEditDialog screen={row} locations={locations} /> : null}
        </div>
      ),
    },
    {
      key: "locationName",
      header: "Location",
      sortable: true,
      render: (row) => (
        <div className="min-w-44 whitespace-normal">
          <div>{row.locationName}</div>
          <div className="text-xs text-body">
            {locations.find((location) => location.id === row.locationId)?.address}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (row) => <StatusDot status={row.status} />,
    },
    {
      key: "contentSource",
      header: "Content source",
      render: (row) => contentSourceLabel(row),
    },
    {
      key: "nowPlaying",
      header: "Now playing",
      render: (row) => (
        <>
          <div>{nowPlayingText(row)}</div>
          {row.lowSpace ? (
            <div className="text-xs text-amber-700 dark:text-amber-400">Low storage</div>
          ) : null}
        </>
      ),
    },
    {
      key: "breaks",
      header: "Breaks",
      render: (row) =>
        canUpdate ? <BreaksAction row={row} /> : row.breaksEnabled ? "On" : "Off",
    },
    {
      key: "hours",
      header: "Hours",
      render: (row) => (canUpdate ? <HoursAction row={row} /> : hoursLabel(row.hours)),
    },
    { key: "lastSeen", header: "Last seen" },
    {
      key: "rowActions",
      header: "",
      render: (row) => (
        <div className="flex items-center justify-end gap-1.5">
          <PreviewAction row={row} />
          {canUpdate ? (
            <ContentSourceAction
              row={row}
              playlists={playlists}
              canvases={canvases}
            />
          ) : null}
        </div>
      ),
    },
  ];

  return <DataTable<ScreenTableRow> columns={columns} rows={rows} />;
}
