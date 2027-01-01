import * as React from "react";

import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

export interface StatTileProps {
  label: string;
  value: React.ReactNode;
  hint?: string;
  /** `brand` is the navy tile that leads a row; the others tint the value. */
  tone?: "default" | "warning" | "danger" | "brand";
  className?: string;
}

const TONE_VALUE: Record<NonNullable<StatTileProps["tone"]>, string> = {
  default: "text-ink",
  warning: "text-amber-600 dark:text-amber-400",
  danger: "text-destructive",
  brand: "text-white",
};

/**
 * Compact KPI card: a small body-copy label above a large display-font value,
 * with an optional hint line. `tone` tints the value for warning / danger, or
 * fills the tile for `brand`.
 */
export function StatTile({
  label,
  value,
  hint,
  tone = "default",
  className,
}: StatTileProps) {
  const brand = tone === "brand";
  return (
    <Card className={cn("gap-1 px-5", brand && "bg-[#1B2A45] ring-[#D9A468]/40", className)}>
      <p className={cn("text-sm", brand ? "text-[#D9A468]" : "text-body")}>{label}</p>
      <p
        className={cn(
          "font-display text-3xl font-bold tracking-tight",
          TONE_VALUE[tone],
        )}
      >
        {value}
      </p>
      {hint ? (
        <p className={cn("text-xs", brand ? "text-white/80" : "text-body")}>{hint}</p>
      ) : null}
    </Card>
  );
}
