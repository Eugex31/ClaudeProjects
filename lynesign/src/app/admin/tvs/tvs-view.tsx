"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Tv } from "lucide-react";
import { toast } from "sonner";

import { Refusal } from "@/app/admin/devices/refusal";
import { saveTvAction } from "@/app/admin/tvs/actions";
import type { TvRow } from "@/lib/platform/tvs";
import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/** A Pi a TV can be with. `label` is its tag or serial number. */
export type PiOption = { id: string; label: string; retired: boolean };

/** The value for no Pi, which is no row's id. */
const NO_PI = "none";

/** The fields of the dialog. Mounted each time it opens, so each opening starts afresh. */
function TvForm({ tv, pis, onSaved }: { tv?: TvRow; pis: PiOption[]; onSaved: () => void }) {
  const [pi, setPi] = React.useState(tv?.deviceId ?? NO_PI);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    formData.set("deviceId", pi === NO_PI ? "" : pi);
    setError(null);
    startTransition(async () => {
      const result = await saveTvAction(formData);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(tv ? "TV saved." : "TV added.");
      onSaved();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      {tv ? <input type="hidden" name="id" value={tv.id} /> : null}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="tv-make">Make</Label>
          <Input id="tv-make" name="make" defaultValue={tv?.make} maxLength={64} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tv-model">Model</Label>
          <Input id="tv-model" name="model" defaultValue={tv?.model} maxLength={64} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tv-size">Size in inches</Label>
          <Input
            id="tv-size"
            name="sizeInches"
            type="number"
            min={1}
            max={200}
            defaultValue={tv?.sizeInches ?? ""}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tv-serial">Serial number</Label>
          <Input id="tv-serial" name="serial" defaultValue={tv?.serial ?? ""} maxLength={64} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="tv-notes">Note</Label>
        <Textarea id="tv-notes" name="notes" defaultValue={tv?.notes ?? ""} maxLength={2000} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="tv-pi">Pi</Label>
        <Select value={pi} onValueChange={setPi}>
          <SelectTrigger id="tv-pi" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PI}>No Pi</SelectItem>
            {pis
              // A retired Pi is offered only to the TV already with it.
              .filter((option) => !option.retired || option.id === tv?.deviceId)
              .map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving" : "Save TV"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Add TV", or "Edit" for an existing one, and the dialog it opens. */
export function TvDialog({ tv, pis }: { tv?: TvRow; pis: PiOption[] }) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {tv ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${tv.make} ${tv.model}`}>
            Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus aria-hidden />
            Add TV
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tv ? "Edit TV" : "Add TV"}</DialogTitle>
          <DialogDescription>A TV LyneSign owns, and the Pi it is with.</DialogDescription>
        </DialogHeader>
        <TvForm tv={tv} pis={pis} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Every TV. With `pis`, each has an Edit button. */
export function TvTable({ tvs, pis }: { tvs: TvRow[]; pis: PiOption[] | null }) {
  const columns: DataTableColumn<TvRow>[] = [
    { key: "make", header: "Make", sortable: true },
    { key: "model", header: "Model", sortable: true },
    {
      key: "sizeInches",
      header: "Size",
      sortable: true,
      render: (tv) => (tv.sizeInches === null ? "" : `${tv.sizeInches} in`),
    },
    { key: "serial", header: "Serial number", sortable: true },
    {
      key: "device",
      header: "Pi",
      render: (tv) =>
        tv.device ? (
          <Link
            href={`/admin/devices/${tv.deviceId}`}
            className="font-medium text-navy underline-offset-4 hover:underline"
          >
            {tv.device.tag ?? tv.device.serial}
          </Link>
        ) : null,
    },
    {
      key: "notes",
      header: "Note",
      render: (tv) => <p className="max-w-64 whitespace-pre-wrap">{tv.notes}</p>,
    },
  ];
  if (pis) {
    columns.push({ key: "edit", header: "", render: (tv) => <TvDialog tv={tv} pis={pis} /> });
  }

  return (
    <DataTable
      rows={tvs}
      pageSize={25}
      columns={columns}
      emptyState={
        <EmptyState
          icon={Tv}
          title="No TVs yet"
          description="Each TV LyneSign owns is entered here by hand."
        />
      }
    />
  );
}
