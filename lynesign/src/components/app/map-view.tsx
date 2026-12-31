"use client";

import * as React from "react";
import { MapPin } from "lucide-react";

import { LocationMap, type Selection } from "@/components/app/location-map";
import { Input } from "@/components/ui/input";
import { toneOf, TONES, type MapLocation } from "@/lib/map/types";
import { cn } from "@/lib/utils";

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const sum = (locations: MapLocation[], of: (location: MapLocation) => number) =>
  locations.reduce((total, location) => total + of(location), 0);

const counts = (online: number, offline: number, unpaired: number) =>
  `${online} online, ${offline} offline, ${unpaired} not paired`;

/** The list of locations beside their pins, both narrowed by one search. */
export function MapView({ locations }: { locations: MapLocation[] }) {
  const [search, setSearch] = React.useState("");
  const [selection, setSelection] = React.useState<Selection>(null);
  const select = React.useCallback((id: string) => setSelection({ id }), []);

  const wanted = search.trim().toLowerCase();
  const shown = React.useMemo(
    () =>
      locations.filter((location) =>
        [location.name, location.customer ?? "", location.address].some((text) =>
          text.toLowerCase().includes(wanted),
        ),
      ),
    [locations, wanted],
  );
  const pinned = React.useMemo(
    () => shown.filter((location) => location.latitude !== null && location.longitude !== null),
    [shown],
  );

  const screens = sum(shown, (location) => location.screens);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-body">
          {`${plural(shown.length, "location")}, ${plural(screens, "screen")}: ${counts(
            sum(shown, (location) => location.online),
            sum(shown, (location) => location.offline),
            sum(shown, (location) => location.unpaired),
          )}`}
        </p>
        <ul aria-label="Pin colours" className="flex flex-wrap gap-3 text-sm text-body">
          {Object.values(TONES).map((tone) => (
            <li role="presentation" key={tone.label} className="flex items-center gap-1">
              <MapPin aria-hidden className="size-4" style={{ color: tone.color }} />
              {tone.label}
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <div className="flex max-h-[70vh] flex-col gap-2">
          <Input
            type="search"
            aria-label="Search locations"
            placeholder={
              locations.some((location) => location.customer)
                ? "Search name, customer, address or ZIP"
                : "Search name, address or ZIP"
            }
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {shown.length === 0 ? (
            <p className="text-sm text-body">No location matches.</p>
          ) : (
            <ul className="space-y-2 overflow-y-auto">
              {shown.map((location) => (
                <li key={location.id}>
                  <button
                    type="button"
                    onClick={() => select(location.id)}
                    aria-pressed={location.id === selection?.id}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-lg border border-input p-3 text-left text-sm",
                      "hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      location.id === selection?.id && "border-ring bg-muted",
                    )}
                  >
                    <MapPin
                      aria-hidden
                      className="mt-0.5 size-5 shrink-0"
                      style={{ color: TONES[toneOf(location.online, location.offline)].color }}
                    />
                    <span className="min-w-0">
                      {location.customer ? (
                        <span className="block font-semibold">{location.customer}</span>
                      ) : null}
                      <span className={cn("block", !location.customer && "font-semibold")}>
                        {location.name}
                      </span>
                      <span className="block text-body">{location.address}</span>
                      {location.warning ? (
                        <span className="block text-amber-600 dark:text-amber-400">
                          {location.warning}
                        </span>
                      ) : null}
                      <span className="block text-body">{location.timeZone}</span>
                      <span className="block text-body">{`Working hours: ${location.hours}`}</span>
                      <span className="block text-body">
                        {location.screens === 0
                          ? "No screens"
                          : `${plural(location.screens, "screen")}: ${counts(location.online, location.offline, location.unpaired)}`}
                      </span>
                      {location.latitude === null || location.longitude === null ? (
                        <span className="block text-destructive">Not on the map</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <LocationMap locations={pinned} selection={selection} onSelect={select} />
      </div>
    </div>
  );
}
