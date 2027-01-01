"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import {
  deleteCampaignAction,
  saveCampaignAction,
  setCampaignEnabledAction,
  startAdUploadAction,
} from "@/app/admin/network/actions";
import { AD_ACCEPT, adFileError, CAMPAIGN_MINUTES } from "@/lib/validation/network";
import { StatesPicker } from "@/components/app/states-picker";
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

export interface CampaignView {
  id: string;
  name: string;
  advertiser: string;
  kind: string;
  mediaUrl: string;
  /** yyyy-mm-dd, as a date field takes it. */
  startsOn: string;
  endsOn: string;
  /** The two days as the table shows them. */
  dates: string;
  allCustomers: boolean;
  organizationIds: string[];
  /** The customers as the table shows them. */
  who: string;
  /** State codes; none means everywhere. */
  states: string[];
  enabled: boolean;
  everyMinutes: number;
  /** How many times it has been on a screen. */
  shown: number;
}

export type Customer = { id: string; name: string };

const UPLOAD_FAILED = "The file could not be uploaded. Try again.";
const number = new Intl.NumberFormat("en-US");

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

/** A labelled choice between two. */
function Choice({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Puts the file in storage and answers where, or why not. */
async function upload(file: File): Promise<{ key: string } | { error: string }> {
  try {
    const started = await startAdUploadAction(file.size, file.type);
    if ("error" in started) return started;
    const { url, headers } = started.upload;
    const sent = await fetch(url, { method: "PUT", headers, body: file });
    return sent.ok ? { key: started.key } : { error: UPLOAD_FAILED };
  } catch {
    return { error: UPLOAD_FAILED };
  }
}

/** The fields of the dialog. Mounted each time it opens, so each opening starts afresh. */
function CampaignForm({
  campaign,
  customers,
  onSaved,
}: {
  campaign?: CampaignView;
  customers: Customer[];
  onSaved: () => void;
}) {
  const [who, setWho] = React.useState(campaign?.allCustomers === false ? "chosen" : "all");
  const [chosen, setChosen] = React.useState<string[]>(campaign?.organizationIds ?? []);
  const [where, setWhere] = React.useState(campaign?.states.length ? "states" : "everywhere");
  const [states, setStates] = React.useState<string[]>(campaign?.states ?? []);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    const refused = file && adFileError(file.size, file.type);
    if (refused) {
      setError(refused);
      return;
    }
    const details = {
      ...(campaign && { id: campaign.id }),
      name: field("name"),
      advertiser: field("advertiser"),
      startsOn: field("startsOn"),
      endsOn: field("endsOn"),
      who: who as "all" | "chosen",
      organizationIds: who === "chosen" ? chosen : [],
      where: where as "everywhere" | "states",
      states: where === "states" ? states : [],
      everyMinutes: Number(field("everyMinutes")),
    };

    setError(null);
    startTransition(async () => {
      const sent = file && (await upload(file));
      if (sent && "error" in sent) {
        setError(sent.error);
        return;
      }
      const result = await saveCampaignAction({ ...details, uploadKey: sent?.key });
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(campaign ? "Campaign saved." : "Campaign added.");
      onSaved();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error ? <Refusal>{error}</Refusal> : null}

      <div className="space-y-1.5">
        <Label htmlFor="campaign-name">Name</Label>
        <Input id="campaign-name" name="name" defaultValue={campaign?.name} required autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="campaign-advertiser">Advertiser</Label>
        <Input
          id="campaign-advertiser"
          name="advertiser"
          defaultValue={campaign?.advertiser}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="campaign-file">Picture or video</Label>
        <Input
          id="campaign-file"
          name="file"
          type="file"
          accept={AD_ACCEPT}
          required={!campaign}
        />
        <p className="text-xs text-body">
          PNG or JPEG up to 10 MB, or MP4 (H.264) up to 100 MB. A video plays to its end, 60
          seconds at most.{campaign ? " Leave empty to keep the current one." : null}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="campaign-starts">First day</Label>
          <Input
            id="campaign-starts"
            name="startsOn"
            type="date"
            defaultValue={campaign?.startsOn}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="campaign-ends">Last day</Label>
          <Input
            id="campaign-ends"
            name="endsOn"
            type="date"
            defaultValue={campaign?.endsOn}
            required
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="campaign-every">Show every (minutes)</Label>
        <Input
          id="campaign-every"
          name="everyMinutes"
          type="number"
          min={CAMPAIGN_MINUTES.min}
          max={CAMPAIGN_MINUTES.max}
          defaultValue={campaign?.everyMinutes ?? CAMPAIGN_MINUTES.default}
          required
        />
        <p className="text-xs text-body">
          It shows after the item on screen finishes, so long videos make it less often.
        </p>
      </div>

      <Choice
        id="campaign-who"
        label="Which customers"
        value={who}
        onChange={setWho}
        options={[
          ["all", "All customers"],
          ["chosen", "Chosen customers"],
        ]}
      />
      {who === "chosen" ? (
        <fieldset className="grid max-h-40 gap-2 overflow-y-auto rounded-lg border border-input p-2">
          <legend className="sr-only">Customers</legend>
          {customers.map((customer) => (
            <label key={customer.id} className="relative flex items-center gap-2">
              <Checkbox
                checked={chosen.includes(customer.id)}
                onCheckedChange={(checked) =>
                  setChosen((ids) =>
                    checked === true
                      ? [...ids, customer.id]
                      : ids.filter((id) => id !== customer.id),
                  )
                }
              />
              {customer.name}
            </label>
          ))}
        </fieldset>
      ) : null}

      <Choice
        id="campaign-where"
        label="Where it appears"
        value={where}
        onChange={setWhere}
        options={[
          ["everywhere", "Everywhere"],
          ["states", "Chosen states"],
        ]}
      />
      {where === "states" ? <StatesPicker chosen={states} onChange={setStates} /> : null}

      <DialogFooter showCloseButton>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving" : "Save campaign"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Add campaign", or "Edit" for an existing one, and the dialog it opens. */
export function CampaignDialog({
  campaign,
  customers,
}: {
  campaign?: CampaignView;
  customers: Customer[];
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {campaign ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${campaign.name}`}>
            Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus aria-hidden />
            Add campaign
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{campaign ? "Edit campaign" : "Add campaign"}</DialogTitle>
          <DialogDescription>
            Shown from the first day to the last, counted where each screen is. Only one ad or
            weather card goes between two items.
          </DialogDescription>
        </DialogHeader>
        <CampaignForm campaign={campaign} customers={customers} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** "Delete", and the dialog that asks first. */
function DeleteCampaign({ campaign }: { campaign: CampaignView }) {
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      const result = await deleteCampaignAction(campaign.id);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(`${campaign.name} was deleted.`);
      setOpen(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Delete ${campaign.name}`}>
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {campaign.name}</DialogTitle>
          <DialogDescription>
            It stops showing on screens and its file is removed. Its showings stay in the
            export. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {error ? <Refusal>{error}</Refusal> : null}
        <DialogFooter showCloseButton>
          <Button variant="destructive" disabled={pending} onClick={onDelete}>
            {pending ? "Deleting" : "Delete campaign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Every campaign, with its switch and its Edit and Delete buttons. */
export function CampaignTable({
  campaigns,
  customers,
}: {
  campaigns: CampaignView[];
  customers: Customer[];
}) {
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  function toggle({ id, name, enabled }: CampaignView) {
    setError(null);
    startTransition(async () => {
      const result = await setCampaignEnabledAction(id, !enabled);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(`${name} is now ${enabled ? "off" : "on"}.`);
    });
  }

  if (campaigns.length === 0) {
    return <p className="text-sm text-body">No network campaigns yet.</p>;
  }

  return (
    <>
      {error ? <Refusal>{error}</Refusal> : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Preview</TableHead>
            <TableHead>Campaign</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead>Shown to</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Times shown</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {campaigns.map((campaign) => (
            <TableRow key={campaign.id}>
              <TableCell>
                {campaign.kind === "VIDEO" ? (
                  <video
                    src={campaign.mediaUrl}
                    aria-label={`${campaign.name} preview`}
                    muted
                    preload="metadata"
                    className="h-12 w-20 object-contain"
                  />
                ) : (
                  // A signed link, which next/image cannot cache.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={campaign.mediaUrl}
                    alt={`${campaign.name} preview`}
                    className="h-12 w-20 object-contain"
                  />
                )}
              </TableCell>
              <TableCell className="max-w-48 whitespace-normal">
                <div className="font-medium">{campaign.name}</div>
                <div className="text-xs text-body">{campaign.advertiser}</div>
              </TableCell>
              <TableCell className="max-w-32 whitespace-normal">
                <div>{campaign.dates}</div>
                <div className="text-xs text-body">Every {campaign.everyMinutes} min</div>
              </TableCell>
              <TableCell className="max-w-48 whitespace-normal">
                <div>{campaign.who}</div>
                <div className="text-xs text-body">
                  {campaign.states.length ? campaign.states.join(", ") : "Everywhere"}
                </div>
              </TableCell>
              <TableCell>
                <Badge variant={campaign.enabled ? "outline" : "secondary"}>
                  {campaign.enabled ? "On" : "Off"}
                </Badge>
              </TableCell>
              <TableCell>{number.format(campaign.shown)}</TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  <CampaignDialog campaign={campaign} customers={customers} />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Switch ${campaign.enabled ? "off" : "on"} ${campaign.name}`}
                    disabled={pending}
                    onClick={() => toggle(campaign)}
                  >
                    {campaign.enabled ? "Switch off" : "Switch on"}
                  </Button>
                  <DeleteCampaign campaign={campaign} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
