"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { createLocation, updateLocation } from "@/app/(app)/locations/actions";
import { HoursFields } from "@/components/app/hours-fields";
import { LocationAddressFields } from "@/components/app/location-address-fields";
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
import type { Week } from "@/lib/hours/week";

const SELECT_CLASS =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export interface LocationFormParent {
  id: string;
  name: string;
}

/** The location being edited, as the form fills it in. */
export interface LocationFormValues {
  id: string;
  name: string;
  parentId: string | null;
  addressLine1: string | null;
  postalCode: string | null;
  city: string | null;
  region: string | null;
  countryCode: string | null;
  timeZone: string;
  locale: string;
  hours: Week | null;
}

export interface LocationFormProps {
  parents: LocationFormParent[];
  /** Edits this location. Without it the form creates one. */
  location?: LocationFormValues;
  triggerLabel?: string;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
}

/**
 * "Add location" trigger, or "Edit" for an existing one, plus the dialog that
 * hosts the form. Submits to the {@link createLocation} or
 * {@link updateLocation} server action; a returned `{ error }` is shown inline
 * and as a toast, and a success closes the dialog and lets the page revalidate.
 */
export function LocationForm({
  parents,
  location,
  triggerLabel = "Add location",
  triggerVariant = "default",
}: LocationFormProps) {
  const organizationId = usePageOrganizationId();
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const result = location
        ? await updateLocation(organizationId, location.id, formData)
        : await createLocation(organizationId, formData);
      if (result?.error) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(location ? "Location saved." : "Location created.");
      setOpen(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        {location ? (
          <Button variant="ghost" size="sm" aria-label={`Edit ${location.name}`}>
            Edit
          </Button>
        ) : (
          <Button variant={triggerVariant} size="sm">
            <Plus aria-hidden />
            {triggerLabel}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{location ? "Edit location" : "Add location"}</DialogTitle>
          <DialogDescription>
            Group your screens by site. The ZIP code sets the time zone and map position.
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
            <Label htmlFor="location-name">Name</Label>
            <Input
              id="location-name"
              name="name"
              defaultValue={location?.name}
              required
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="location-parent">Parent location</Label>
            <select
              id="location-parent"
              name="parentId"
              defaultValue={location?.parentId ?? ""}
              className={SELECT_CLASS}
            >
              <option value="">None</option>
              {parents
                .filter((parent) => parent.id !== location?.id)
                .map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.name}
                  </option>
                ))}
            </select>
          </div>

          <LocationAddressFields location={location} />

          <HoursFields name="hours" defaultValue={location?.hours ?? null} />

          <div className="space-y-1.5">
            <Label htmlFor="location-locale">Locale</Label>
            <Input id="location-locale" name="locale" defaultValue={location?.locale ?? "en-US"} />
          </div>

          <DialogFooter showCloseButton>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving" : location ? "Save changes" : "Create location"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
