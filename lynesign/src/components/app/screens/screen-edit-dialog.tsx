"use client";

import * as React from "react";
import { toast } from "sonner";

import { updateScreen } from "@/app/(app)/screens/actions";
import { usePageOrganizationId } from "@/components/app/page-organization";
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
import type { LocationSummary } from "@/lib/locations/summary";

const SELECT_CLASS =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** A location as the Locations list describes it. */
export type ScreenPlace = Pick<LocationSummary, "id" | "name" | "address" | "timeZone" | "hours">;

/** "Edit" for one screen: its name, and the location it is at. */
export function ScreenEditDialog({
  screen,
  locations,
}: {
  screen: { id: string; name: string; locationId: string };
  locations: ScreenPlace[];
}) {
  const organizationId = usePageOrganizationId();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(screen.name);
  const [locationId, setLocationId] = React.useState(screen.locationId);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const place = locations.find((location) => location.id === locationId);
  const id = `screen-edit-${screen.id}`;

  function onOpenChange(next: boolean) {
    if (next) {
      setName(screen.name);
      setLocationId(screen.locationId);
      setError(null);
    }
    setOpen(next);
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await updateScreen(organizationId, screen.id, { name, locationId });
      if (result?.error) {
        setError(result.error);
        return;
      }
      toast.success("Screen saved.");
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Edit ${screen.name}`}>
          Edit
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit screen</DialogTitle>
          <DialogDescription>
            A screen follows the time zone and working hours of its location.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="space-y-4">
          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-location`}>Location</Label>
            <select
              id={`${id}-location`}
              className={SELECT_CLASS}
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>

          {place ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-body">Address</dt>
              <dd>{place.address}</dd>
              <dt className="text-body">Time zone</dt>
              <dd>{place.timeZone}</dd>
              <dt className="text-body">Working hours</dt>
              <dd>{place.hours}</dd>
            </dl>
          ) : null}

          <DialogFooter showCloseButton>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
