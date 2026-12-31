"use client";

import * as React from "react";
import { toast } from "sonner";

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

/**
 * "Remove", which asks first. Where the thing cannot be removed yet, the dialog
 * says why and has nothing to confirm with.
 */
export function RemoveButton({
  name,
  description,
  blocked,
  variant = "ghost",
  onRemove,
}: {
  name: string;
  description: string;
  blocked?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  onRemove: () => Promise<{ error?: string }>;
}) {
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await onRemove();
      if (result?.error) {
        setError(result.error);
        return;
      }
      toast.success(`${name} removed.`);
      setOpen(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant} size="sm" aria-label={`Remove ${name}`}>
          Remove
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {name}?</DialogTitle>
          <DialogDescription>{blocked ?? description}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        <DialogFooter showCloseButton>
          {blocked ? null : (
            <Button variant="destructive" disabled={pending} onClick={remove}>
              {pending ? "Removing" : "Remove"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
