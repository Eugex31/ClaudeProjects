"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import {
  saveBreakSettingsAction,
  saveSponsorAction,
  setSponsorEnabledAction,
} from "@/app/admin/breaks/actions";
import { US_STATES } from "@/lib/places/us-states";
import {
  BREAK_SECONDS,
  EVERY_MINUTES,
  LOGO_TOO_BIG,
  MAX_LOGO_BYTES,
} from "@/lib/validation/breaks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface SponsorRow {
  id: string;
  name: string;
  logoUrl: string;
  /** yyyy-mm-dd, as a date field takes it. */
  startsOn: string;
  endsOn: string;
  /** The two days as the table shows them. */
  dates: string;
  /** State codes; none means everywhere. */
  states: string[];
  enabled: boolean;
  /** How many breaks showed it on each of the last 30 days that had any, newest first. */
  plays: { day: string; count: number }[];
}

const number = new Intl.NumberFormat("en-US");

/** A sponsor's total, opening to its days. */
function Plays({ plays }: { plays: SponsorRow["plays"] }) {
  if (plays.length === 0) return "0";
  return (
    <details>
      <summary className="cursor-pointer">
        {number.format(plays.reduce((total, { count }) => total + count, 0))}
      </summary>
      <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-body">
        {plays.map(({ day, count }) => (
          <li key={day}>
            {day}: {number.format(count)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Refusal({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}

/** How often a break happens and how long it lasts, on every screen. */
export function BreakSettingsForm({
  everyMinutes,
  seconds,
}: {
  everyMinutes: number;
  seconds: number;
}) {
  const [every, setEvery] = React.useState(String(everyMinutes));
  const [lasts, setLasts] = React.useState(String(seconds));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await saveBreakSettingsAction(Number(every), Number(lasts));
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("Settings saved.");
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="breaks-every">Minutes between breaks</Label>
          <Input
            id="breaks-every"
            type="number"
            required
            {...EVERY_MINUTES}
            className="w-44"
            value={every}
            onChange={(event) => setEvery(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="breaks-seconds">Seconds each break lasts</Label>
          <Input
            id="breaks-seconds"
            type="number"
            required
            {...BREAK_SECONDS}
            className="w-44"
            value={lasts}
            onChange={(event) => setLasts(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving" : "Save"}
        </Button>
      </div>
    </form>
  );
}

/** The fields of the dialog. Mounted each time it opens, so each opening starts afresh. */
function SponsorForm({ sponsor, onSaved }: { sponsor?: SponsorRow; onSaved: () => void }) {
  const [where, setWhere] = React.useState(sponsor?.states.length ? "states" : "everywhere");
  const [states, setStates] = React.useState<string[]>(sponsor?.states ?? []);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    // Checked here too: the server refuses a far larger upload before the action
    // runs, with no message to show.
    const logo = (form.elements.namedItem("logo") as HTMLInputElement).files?.[0];
    if (logo && logo.size > MAX_LOGO_BYTES) {
      setError(LOGO_TOO_BIG);
      return;
    }
    const formData = new FormData(form);
    // An untouched file field posts an empty file, which is not a new logo.
    if (!logo) formData.delete("logo");
    formData.set("where", where);
    if (where === "states") states.forEach((code) => formData.append("states", code));

    setError(null);
    startTransition(async () => {
      const result = await saveSponsorAction(formData);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(sponsor ? "Sponsor saved." : "Sponsor added.");
      onSaved();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      {sponsor ? <input type="hidden" name="id" value={sponsor.id} /> : null}

      <div className="space-y-1.5">
        <Label htmlFor="sponsor-name">Name</Label>
        <Input id="sponsor-name" name="name" defaultValue={sponsor?.name} required autoFocus />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sponsor-logo">Logo</Label>
        <Input
          id="sponsor-logo"
          name="logo"
          type="file"
          accept="image/png,image/jpeg"
          required={!sponsor}
        />
        <p className="text-xs text-body">
          PNG or JPEG, 500 KB at most.{sponsor ? " Leave empty to keep the current one." : null}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="sponsor-starts">First day</Label>
          <Input
            id="sponsor-starts"
            name="startsOn"
            type="date"
            defaultValue={sponsor?.startsOn}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sponsor-ends">Last day</Label>
          <Input
            id="sponsor-ends"
            name="endsOn"
            type="date"
            defaultValue={sponsor?.endsOn}
            required
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="sponsor-where">Where it appears</Label>
        <Select value={where} onValueChange={setWhere}>
          <SelectTrigger id="sponsor-where" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="everywhere">Everywhere</SelectItem>
            <SelectItem value="states">Chosen states</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {where === "states" ? (
        <fieldset className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-input p-2">
          <legend className="sr-only">States</legend>
          {US_STATES.map((state) => (
            <label key={state.code} className="relative flex items-center gap-2">
              <Checkbox
                checked={states.includes(state.code)}
                onCheckedChange={(checked) =>
                  setStates((chosen) =>
                    checked === true
                      ? [...chosen, state.code]
                      : chosen.filter((code) => code !== state.code),
                  )
                }
              />
              {state.name}
            </label>
          ))}
        </fieldset>
      ) : null}

      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving" : "Save sponsor"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Add sponsor", or "Edit" for an existing one, and the dialog it opens. */
export function SponsorDialog({ sponsor }: { sponsor?: SponsorRow }) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {sponsor ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${sponsor.name}`}>
            Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus aria-hidden />
            Add sponsor
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{sponsor ? "Edit sponsor" : "Add sponsor"}</DialogTitle>
          <DialogDescription>
            Its logo is shown with the weather from the first day to the last. Sponsors that
            share a screen take turns.
          </DialogDescription>
        </DialogHeader>
        <SponsorForm sponsor={sponsor} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Every sponsor, with its switch and its Edit button. */
export function SponsorTable({ sponsors }: { sponsors: SponsorRow[] }) {
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  function toggle({ id, name, enabled }: SponsorRow) {
    setError(null);
    startTransition(async () => {
      const result = await setSponsorEnabledAction(id, !enabled);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(`${name} is now ${enabled ? "off" : "on"}.`);
    });
  }

  if (sponsors.length === 0) {
    return (
      <p className="text-sm text-body">
        No sponsors yet. The weather shows with no sponsor line.
      </p>
    );
  }

  return (
    <>
      {error ? <Refusal>{error}</Refusal> : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Logo</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead>Where</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Shown, last 30 days</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sponsors.map((sponsor) => (
            <TableRow key={sponsor.id}>
              <TableCell>
                {/* A signed link, which next/image cannot cache. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sponsor.logoUrl}
                  alt={`${sponsor.name} logo`}
                  className="h-8 w-20 object-contain"
                />
              </TableCell>
              <TableCell>{sponsor.name}</TableCell>
              <TableCell>{sponsor.dates}</TableCell>
              <TableCell className="max-w-48 whitespace-normal">
                {sponsor.states.length ? sponsor.states.join(", ") : "Everywhere"}
              </TableCell>
              <TableCell>
                <Badge variant={sponsor.enabled ? "outline" : "secondary"}>
                  {sponsor.enabled ? "On" : "Off"}
                </Badge>
              </TableCell>
              <TableCell>
                <Plays plays={sponsor.plays} />
              </TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  <SponsorDialog sponsor={sponsor} />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Switch ${sponsor.enabled ? "off" : "on"} ${sponsor.name}`}
                    disabled={pending}
                    onClick={() => toggle(sponsor)}
                  >
                    {sponsor.enabled ? "Switch off" : "Switch on"}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
