"use client";

import * as React from "react";

import {
  changePlanAction,
  extendTrialAction,
  reactivateAction,
  suspendAction,
} from "@/app/admin/actions";
import type { AccessState } from "@/lib/access";
import type { PAID_PLANS } from "@/lib/admin/organizations";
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

type Plan = (typeof PAID_PLANS)[number];

// Only the type comes from the server, which keeps the database out of this
// bundle. The Record fails to compile if the two lists drift apart.
const PLAN_LABELS: Record<Plan, string> = {
  STARTER: "Starter",
  GROWTH: "Growth",
  ENTERPRISE: "Enterprise",
};

export interface AccountActionsProps {
  organizationId: string;
  name: string;
  access: AccessState;
  onTrial: boolean;
  screensPaired: number;
  /** The paid plan it is on, or null on trial or with no plan. */
  planKey: Plan | null;
  /** Why the account is free, or null when it pays. */
  freeReason: string | null;
  /** What the signed-in admin's role allows. The server checks each action again. */
  can: { changePlan: boolean; changeFree: boolean; suspend: boolean };
  /** The last trial end date they may choose, or null for no limit. */
  latestTrialDate: string | null;
}

/**
 * What the platform admin can change about one organization: its plan and whether
 * that is free, its trial end while on trial, and whether it is suspended. Only
 * the controls their role can use are drawn. Suspending asks first.
 */
export function AccountActions({
  organizationId,
  name,
  access,
  onTrial,
  screensPaired,
  planKey,
  freeReason,
  can,
  latestTrialDate,
}: AccountActionsProps) {
  const [pending, startTransition] = React.useTransition();
  const [plan, setPlan] = React.useState<Plan | "">(planKey ?? "");
  const [free, setFree] = React.useState(freeReason !== null);
  const [reason, setReason] = React.useState(freeReason ?? "");
  const [endDate, setEndDate] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  function run(action: () => Promise<{ error?: string }>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      setError(result.error ?? null);
      setConfirmOpen(false);
    });
  }

  const screens = `${screensPaired} ${screensPaired === 1 ? "screen" : "screens"}`;
  const suspendEffect =
    access === "trialEnded"
      ? `The trial has ended, so ${screens} already ${screensPaired === 1 ? "gets" : "get"} no content.`
      : `${screens} will stop showing content.`;

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {can.changePlan && (can.changeFree || freeReason === null) ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="plan">Plan</Label>
            <Select value={plan} onValueChange={(value) => setPlan(value as Plan)}>
              <SelectTrigger id="plan" className="w-44">
                <SelectValue placeholder="Choose a plan" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PLAN_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {can.changeFree ? (
            <div className="flex h-8 items-center gap-2">
              <Checkbox id="free" checked={free} onCheckedChange={(value) => setFree(value === true)} />
              <Label htmlFor="free">Free (100% discount)</Label>
            </div>
          ) : null}
          {free ? (
            <div className="space-y-1.5">
              <Label htmlFor="free-reason">Reason</Label>
              <Input
                id="free-reason"
                className="w-72"
                maxLength={200}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          ) : null}
          <Button
            variant="outline"
            disabled={pending || !plan || (free && !reason.trim())}
            onClick={() =>
              plan && run(() => changePlanAction(organizationId, plan, free ? reason : null))
            }
          >
            Save
          </Button>
        </div>
      ) : null}

      {onTrial ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="trial-end">Trial ends on (UTC)</Label>
            <Input
              id="trial-end"
              type="date"
              className="w-44"
              max={latestTrialDate ?? undefined}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </div>
          <Button
            variant="outline"
            disabled={pending || !endDate}
            onClick={() => run(() => extendTrialAction(organizationId, endDate))}
          >
            Extend trial
          </Button>
        </div>
      ) : null}

      {!can.suspend ? null : access === "suspended" ? (
        <Button disabled={pending} onClick={() => run(() => reactivateAction(organizationId))}>
          Reactivate
        </Button>
      ) : (
        <Button variant="destructive" disabled={pending} onClick={() => setConfirmOpen(true)}>
          Suspend
        </Button>
      )}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspend {name}</DialogTitle>
            <DialogDescription>{suspendEffect}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => run(() => suspendAction(organizationId))}
            >
              Suspend account
            </Button>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
