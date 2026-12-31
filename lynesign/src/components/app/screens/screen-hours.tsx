"use client";

import * as React from "react";
import { toast } from "sonner";

import { HoursFields } from "@/components/app/hours-fields";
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
import { hoursLabel, type Week } from "@/lib/hours/week";

/** Changes whose hours a screen keeps. The button says which, unless given a text. */
export function ScreenHoursButton({
  screenName,
  hours,
  text,
  onSave,
}: {
  screenName: string;
  hours: Week | null;
  text?: string;
  onSave: (field: string) => Promise<{ error?: string }>;
}) {
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = String(new FormData(event.currentTarget).get("hours"));
    startTransition(async () => {
      const result = await onSave(field);
      if (result?.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Hours saved.");
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Change hours of ${screenName}`}>
          {text ?? hoursLabel(hours)}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Hours of {screenName}</DialogTitle>
          <DialogDescription>
            For a screen that runs at other times than its location.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <HoursFields name="hours" defaultValue={hours} ofScreen />
          <DialogFooter showCloseButton>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving" : "Save hours"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
