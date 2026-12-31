"use client";

import * as React from "react";
import { Package, Upload } from "lucide-react";
import { toast } from "sonner";

import { Refusal } from "@/app/admin/devices/refusal";
import {
  offerReleaseAction,
  publishReleaseAction,
  startReleaseUploadAction,
} from "@/app/admin/releases/actions";
import { DataTable, type DataTableColumn } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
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
import { Label } from "@/components/ui/label";

const UPLOAD_FAILED = "The file could not be uploaded. Try again.";

/** A Pi in service that a release can be sent to. */
export type PiOption = { id: string; label: string; detail: string };

export type ReleaseView = { id: string; version: string; size: string; published: string };

/** The button that takes a `.lsrelease` file, puts it in storage and publishes it. */
export function UploadRelease() {
  const input = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  /** Answers why it was refused, or null. */
  async function send(file: File): Promise<string | null> {
    const started = await startReleaseUploadAction(file.size);
    if ("error" in started) return started.error;
    const { url, headers } = started.upload;
    const sent = await fetch(url, { method: "PUT", headers, body: file });
    if (!sent.ok) return UPLOAD_FAILED;
    const published = await publishReleaseAction(started.key);
    if ("error" in published) return published.error;
    toast.success(`Release ${published.version} published.`);
    return null;
  }

  async function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // So that choosing the same file again is a change.
    event.target.value = "";
    if (!file) return;
    setError(null);
    setPending(true);
    setError(await send(file).catch(() => UPLOAD_FAILED));
    setPending(false);
  }

  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        accept=".lsrelease"
        aria-label="Release file"
        className="hidden"
        onChange={onChange}
      />
      <Button size="sm" disabled={pending} onClick={() => input.current?.click()}>
        <Upload aria-hidden />
        {pending ? "Uploading" : "Upload release"}
      </Button>
      {error ? <Refusal>{error}</Refusal> : null}
    </div>
  );
}

function Tick({
  id,
  checked,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id}>{children}</Label>
    </div>
  );
}

/** The fields of the dialog. Mounted each time it opens. */
function SendForm({
  releaseId,
  pis,
  onSent,
}: {
  releaseId: string;
  pis: PiOption[];
  onSent: () => void;
}) {
  const [all, setAll] = React.useState(false);
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [installNow, setInstallNow] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!all && chosen.length === 0) {
      setError("Choose a Pi.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await offerReleaseAction(releaseId, all ? "all" : chosen, installNow);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      toast.success(`Release sent to ${result.count} ${result.count === 1 ? "Pi" : "Pis"}.`);
      onSent();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}
      <Tick id="send-all" checked={all} onChange={setAll}>
        All Pis
      </Tick>
      {all ? null : (
        <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border border-hairline p-3">
          {pis.length === 0 ? <p className="text-sm text-body">No Pi is in service.</p> : null}
          {pis.map((pi) => (
            <Tick
              key={pi.id}
              id={`send-${pi.id}`}
              checked={chosen.includes(pi.id)}
              onChange={(on) =>
                setChosen((ids) => (on ? [...ids, pi.id] : ids.filter((id) => id !== pi.id)))
              }
            >
              <span>{pi.label}</span>
              <span className="font-normal text-body">{pi.detail}</span>
            </Tick>
          ))}
        </div>
      )}
      <Tick id="send-now" checked={installNow} onChange={setInstallNow}>
        Install now
      </Tick>
      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending" : "Send release"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SendDialog({
  release,
  pis,
}: {
  release: { id: string; version: string };
  pis: PiOption[];
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Send ${release.version}`}>
          Send
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send release {release.version}</DialogTitle>
          <DialogDescription>
            A Pi installs it between 2 and 4 in the morning where its screen is. A Pi with no
            screen installs it at once. Install now does that for a Pi that checks in within 15
            minutes; after that it waits for the night.
          </DialogDescription>
        </DialogHeader>
        <SendForm releaseId={release.id} pis={pis} onSent={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Every release. With `pis`, each has a Send button. */
export function ReleaseTable({
  releases,
  pis,
}: {
  releases: ReleaseView[];
  pis: PiOption[] | null;
}) {
  const columns: DataTableColumn<ReleaseView>[] = [
    { key: "version", header: "Version", sortable: true },
    { key: "size", header: "Size" },
    { key: "published", header: "Published" },
  ];
  if (pis) {
    columns.push({
      key: "send",
      header: "",
      render: (release) => <SendDialog release={release} pis={pis} />,
    });
  }

  return (
    <DataTable
      rows={releases}
      pageSize={25}
      columns={columns}
      emptyState={
        <EmptyState
          icon={Package}
          title="No releases yet"
          description="A release is built and signed with npm run player:release, then uploaded here."
        />
      }
    />
  );
}
