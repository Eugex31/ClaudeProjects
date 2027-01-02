"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import {
  saveBreakSettingsAction,
  saveSponsorAction,
  setSponsorEnabledAction,
  setWeatherBreaksAction,
  startSponsorUploadAction,
} from "@/app/admin/breaks/actions";
import {
  BANNER_ACCEPT,
  BANNER_SIZE,
  bannerFileError,
  BREAK_SECONDS,
  EVERY_MINUTES,
} from "@/lib/validation/breaks";
import { StatesPicker } from "@/components/app/states-picker";
import { Badge } from "@/components/ui/badge";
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
  bannerUrl: string;
  video: boolean;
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

/** Stops the weather forecast on every screen, once confirmed, or starts it. */
export function WeatherSwitch({ on }: { on: boolean }) {
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function change() {
    setError(null);
    startTransition(async () => {
      const result = await setWeatherBreaksAction(!on);
      setConfirming(false);
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <p className="text-sm text-body">The weather forecast is {on ? "running" : "stopped"}.</p>
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={on ? () => setConfirming(true) : change}
        >
          {on ? "Stop weather" : "Start weather"}
        </Button>
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Stop the weather forecast</DialogTitle>
            <DialogDescription>
              It leaves every screen of every customer within about a minute. Trivia, puzzles and
              network campaigns go on.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive" disabled={pending} onClick={change}>
              Stop weather
            </Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Keep it running
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const UPLOAD_FAILED = "The banner could not be uploaded. Try again.";

/** Puts the file in storage and answers where, or why not. */
async function upload(file: File): Promise<{ key: string } | { error: string }> {
  try {
    const started = await startSponsorUploadAction(file.size, file.type);
    if ("error" in started) return started;
    const { url, headers } = started.upload;
    const sent = await fetch(url, { method: "PUT", headers, body: file });
    return sent.ok ? { key: started.key } : { error: UPLOAD_FAILED };
  } catch {
    return { error: UPLOAD_FAILED };
  }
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
    const banner = (form.elements.namedItem("banner") as HTMLInputElement).files?.[0];
    const refused = banner && bannerFileError(banner.size, banner.type);
    if (refused) {
      setError(refused);
      return;
    }
    const formData = new FormData(form);
    // The file goes straight to storage, so the server is told only where.
    formData.delete("banner");
    formData.set("where", where);
    if (where === "states") states.forEach((code) => formData.append("states", code));

    setError(null);
    startTransition(async () => {
      if (banner) {
        const uploaded = await upload(banner);
        if ("error" in uploaded) {
          setError(uploaded.error);
          return;
        }
        formData.set("uploadKey", uploaded.key);
      }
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
        <Label htmlFor="sponsor-banner">Banner</Label>
        <Input
          id="sponsor-banner"
          name="banner"
          type="file"
          accept={BANNER_ACCEPT}
          required={!sponsor}
        />
        <p className="text-xs text-body">
          MP4 or GIF for motion, PNG or JPEG for still, 20 MB at most. Best size {BANNER_SIZE}.
          {sponsor ? " Leave empty to keep the current one." : null}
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

      {where === "states" ? <StatesPicker chosen={states} onChange={setStates} /> : null}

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
            Its banner is shown under the weather from the first day to the last. Sponsors that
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
        No sponsors yet. The weather shows with no banner.
      </p>
    );
  }

  return (
    <>
      {error ? <Refusal>{error}</Refusal> : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Banner</TableHead>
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
                {sponsor.video ? (
                  <video
                    src={sponsor.bannerUrl}
                    aria-label={`${sponsor.name} banner`}
                    muted
                    autoPlay
                    loop
                    playsInline
                    className="h-8 w-24 min-w-24 object-contain"
                  />
                ) : (
                  // A signed link, which next/image cannot cache.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={sponsor.bannerUrl}
                    alt={`${sponsor.name} banner`}
                    className="h-8 w-24 min-w-24 object-contain"
                  />
                )}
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
