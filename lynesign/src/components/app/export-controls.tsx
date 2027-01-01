/** The buttons that download a report. Plain links and forms: no script needed. */

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ExportLink({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild variant="outline">
      <a href={href} download>
        {label}
      </a>
    </Button>
  );
}

/** For a report of a range of days, which `from` and `to` start as. */
export function ExportForm({
  action,
  label,
  from,
  to,
  children,
}: {
  action: string;
  label: string;
  from: string;
  to: string;
  /** More of the form's fields, after the dates. */
  children?: React.ReactNode;
}) {
  return (
    <form action={action} method="get" className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm text-body">
        From
        <Input type="date" name="from" defaultValue={from} required />
      </label>
      <label className="flex flex-col gap-1 text-sm text-body">
        To
        <Input type="date" name="to" defaultValue={to} required />
      </label>
      {children}
      <Button type="submit" variant="outline">
        {label}
      </Button>
    </form>
  );
}

/** A filter of a report: one of `options`, or `all` of them. */
export function ExportChoice({
  label,
  name,
  all,
  options,
}: {
  label: string;
  name: string;
  all: string;
  options: Array<{ value: string; text: string }>;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm text-body">
      {label}
      <select
        name={name}
        className="h-9 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.text}
          </option>
        ))}
      </select>
    </label>
  );
}
