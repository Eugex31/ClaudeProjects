import Link from "next/link";
import { List, Map as MapIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/** The two ways to see the same locations. */
export function LocationViews({
  base,
  current,
}: {
  base: "/locations" | "/admin/locations";
  current: "list" | "map";
}) {
  const views = [
    { view: "list", href: base, label: "List View", Icon: List },
    { view: "map", href: `${base}/map`, label: "Map View", Icon: MapIcon },
  ] as const;

  return (
    <nav aria-label="Location views" className="flex gap-2">
      {views.map(({ view, href, label, Icon }) => (
        <Button key={view} asChild size="sm" variant={view === current ? "default" : "outline"}>
          <Link href={href} aria-current={view === current ? "page" : undefined}>
            <Icon aria-hidden />
            {label}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
