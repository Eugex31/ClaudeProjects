"use client";

import * as React from "react";
import { toast } from "sonner";

import {
  assignDeviceAction,
  retireDeviceAction,
  saveDeviceDetailsAction,
  saveDeviceHoursAction,
  sendCommandAction,
  unassignDeviceAction,
} from "@/app/admin/devices/actions";
import { Refusal } from "@/app/admin/devices/refusal";
import { NO_CHOICE, TargetFields, targetOf } from "@/app/admin/devices/target-fields";
import { offerReleaseAction } from "@/app/admin/releases/actions";
import type { DeviceCommand, ScreenTarget, TargetCustomer } from "@/lib/devices/types";
import type { Week } from "@/lib/hours/week";
import { COMMAND_LABELS, DEVICE_COMMANDS } from "@/lib/validation/devices";
import { ScreenHoursButton } from "@/components/app/screens/screen-hours";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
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

/**
 * The fields of the dialog, then, when another Pi has the screen chosen, the
 * confirmation that takes it. Mounted each time the dialog opens.
 */
function AssignForm({
  id,
  name,
  customers,
  onAssigned,
}: {
  id: string;
  /** This Pi's tag or serial number. */
  name: string;
  customers: TargetCustomer[];
  onAssigned: () => void;
}) {
  const [choice, setChoice] = React.useState(NO_CHOICE);
  const [held, setHeld] = React.useState<{ target: ScreenTarget; heldBy: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function assign(target: ScreenTarget, confirmed: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await assignDeviceAction(id, target, confirmed);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.heldBy) {
        setHeld({ target, heldBy: result.heldBy });
        return;
      }
      toast.success("Screen assigned. The Pi picks it up at its next check-in.");
      onAssigned();
    });
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = targetOf(choice);
    if ("error" in chosen) {
      setError(chosen.error);
      return;
    }
    const { target } = chosen;
    if (!target) {
      setError("Choose a customer.");
      return;
    }
    assign(target, false);
  }

  if (held) {
    return (
      <div className="space-y-4">
        {error ? <Refusal>{error}</Refusal> : null}
        <p className="text-sm font-medium text-ink">
          {held.heldBy} has that screen. {held.heldBy} stops playing within a minute, even if{" "}
          {name} is offline.
        </p>
        <p className="text-sm text-body">
          To keep it playing until a Pi is set up on site, make a license code for the screen
          instead. A license code made for that screen moves it only when the code is entered.
        </p>
        <DialogFooter>
          <Button variant="destructive" disabled={pending} onClick={() => assign(held.target, true)}>
            {pending ? "Moving" : "Move screen"}
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      <TargetFields customers={customers} choice={choice} onChange={setChoice} />
      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Assigning" : "Assign screen"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AssignDialog({
  id,
  name,
  customers,
}: {
  id: string;
  name: string;
  customers: TargetCustomer[];
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">Assign</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Assign a screen</DialogTitle>
          <DialogDescription>
            A screen another Pi has moves to this one, once you confirm it. A new screen counts
            against the customer&apos;s plan.
          </DialogDescription>
        </DialogHeader>
        <AssignForm
          id={id}
          name={name}
          customers={customers}
          onAssigned={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

type ReleaseOption = { id: string; version: string };

/** The fields of the dialog. Mounted each time it opens. */
function InstallForm({
  id,
  releases,
  onSent,
}: {
  id: string;
  releases: ReleaseOption[];
  onSent: () => void;
}) {
  const [releaseId, setReleaseId] = React.useState(releases[0].id);
  const [installNow, setInstallNow] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await offerReleaseAction(releaseId, [id], installNow);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      toast.success("Release sent.");
      onSent();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="space-y-1.5">
        <Label htmlFor="install-release">Release</Label>
        <Select value={releaseId} onValueChange={setReleaseId}>
          <SelectTrigger id="install-release" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {releases.map((release) => (
              <SelectItem key={release.id} value={release.id}>
                {release.version}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id="install-now"
          checked={installNow}
          onCheckedChange={(value) => setInstallNow(value === true)}
        />
        <Label htmlFor="install-now">Install now</Label>
      </div>
      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending" : "Send release"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function InstallDialog({ id, releases }: { id: string; releases: ReleaseOption[] }) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Install release
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Install a release</DialogTitle>
          <DialogDescription>
            The Pi installs it between 2 and 4 in the morning where its screen is. With no screen
            it installs at once. Install now does that for a Pi that checks in within 15 minutes;
            after that it waits for the night.
          </DialogDescription>
        </DialogHeader>
        <InstallForm id={id} releases={releases} onSent={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** The two changes made only once confirmed. */
const CONFIRMED = {
  unassign: {
    action: unassignDeviceAction,
    title: "Unassign",
    button: "Unassign Pi",
    warning: "It stops playing its screen and shows its waiting screen. The screen stays.",
    done: "Pi unassigned.",
  },
  retire: {
    action: retireDeviceAction,
    title: "Retire",
    button: "Retire Pi",
    warning:
      "It can no longer check in or play. It comes back only with a new license code, typed in on site.",
    done: "Pi retired.",
  },
};

const SENT = {
  "restart-player": "The player restarts at the Pi's next check-in.",
  reboot: "The Pi restarts at its next check-in.",
};

/** What the team can do with a Pi that is in service. */
export function DeviceActions({
  id,
  name,
  hasScreen,
  customers,
  releases,
}: {
  id: string;
  /** The Pi's tag or serial number. */
  name: string;
  hasScreen: boolean;
  customers: TargetCustomer[];
  /** The releases that can be sent to the Pi, newest first. Empty for all but an Owner. */
  releases: ReleaseOption[];
}) {
  const [confirming, setConfirming] = React.useState<keyof typeof CONFIRMED | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function run(action: () => Promise<{ error?: string }>, done: string) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      setConfirming(null);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(done);
    });
  }

  const send = (command: DeviceCommand) => run(() => sendCommandAction(id, command), SENT[command]);
  const change = confirming ? CONFIRMED[confirming] : null;

  return (
    <div className="space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="flex flex-wrap gap-2">
        <AssignDialog id={id} name={name} customers={customers} />
        {hasScreen ? (
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => setConfirming("unassign")}
          >
            Unassign
          </Button>
        ) : null}
        {DEVICE_COMMANDS.map((command) => (
          <Button
            key={command}
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => send(command)}
          >
            {COMMAND_LABELS[command]}
          </Button>
        ))}
        {releases.length > 0 ? <InstallDialog id={id} releases={releases} /> : null}
        <Button
          variant="destructive"
          size="sm"
          disabled={pending}
          onClick={() => setConfirming("retire")}
        >
          Retire
        </Button>
      </div>

      <Dialog open={change !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {change ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {change.title} {name}
              </DialogTitle>
              <DialogDescription>{change.warning}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() => run(() => change.action(id), change.done)}
              >
                {change.button}
              </Button>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

/** The team's own label and note for a Pi. */
/** The hours of the screen this Pi plays, changed for the customer. */
export function DeviceHours({
  id,
  screenId,
  screenName,
  hours,
}: {
  id: string;
  screenId: string;
  screenName: string;
  hours: Week | null;
}) {
  return (
    <ScreenHoursButton
      screenName={screenName}
      hours={hours}
      text="Change hours"
      onSave={(field) => saveDeviceHoursAction(id, screenId, field)}
    />
  );
}

export function DetailsForm({ id, tag, notes }: { id: string; tag: string; notes: string }) {
  const [label, setLabel] = React.useState(tag);
  const [note, setNote] = React.useState(notes);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await saveDeviceDetailsAction(id, { tag: label, notes: note });
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("Saved.");
    });
  }

  return (
    <form onSubmit={onSubmit} className="max-w-prose space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="space-y-1.5">
        <Label htmlFor="device-tag">Tag</Label>
        <Input
          id="device-tag"
          maxLength={64}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="device-notes">Notes</Label>
        <Textarea
          id="device-notes"
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving" : "Save"}
      </Button>
    </form>
  );
}
