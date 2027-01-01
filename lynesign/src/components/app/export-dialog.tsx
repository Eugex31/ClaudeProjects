"use client";

/** A report's window: what to put in it, then a plain form that downloads it. */

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type ExportDialogProps = {
  label: string;
  action: string;
  columns: string[];
  /** The filters, as fields of the form. */
  children: React.ReactNode;
};

export function ExportDialog(props: ExportDialogProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{props.label}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{props.label}</DialogTitle>
          <DialogDescription>Choose what goes into the file.</DialogDescription>
        </DialogHeader>
        {/* Closed after the browser has sent the form: gone sooner, it sends nothing. */}
        <ExportChoices {...props} onSent={() => setTimeout(() => setOpen(false))} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the window, so that each opening starts with every column. */
function ExportChoices({
  action,
  columns,
  children,
  onSent,
}: ExportDialogProps & { onSent: () => void }) {
  const [left, setLeft] = React.useState<ReadonlySet<string>>(new Set());

  function toggle(column: string) {
    const next = new Set(left);
    if (!next.delete(column)) next.add(column);
    setLeft(next);
  }

  return (
    <form action={action} method="get" onSubmit={onSent} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
      <fieldset>
        <legend className="mb-2 text-sm text-body">Columns</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {columns.map((column) => (
            <label key={column} className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                name="column"
                value={column}
                checked={!left.has(column)}
                onChange={() => toggle(column)}
                className="size-4 accent-primary"
              />
              {column}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" disabled={left.size === columns.length}>
          Download
        </Button>
      </div>
    </form>
  );
}
