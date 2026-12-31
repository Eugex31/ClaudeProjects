"use client";

import * as React from "react";
import type { Map as LibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { toneOf, TONES, type MapLocation } from "@/lib/map/types";

/** OpenStreetMap tiles from OpenFreeMap: free, with no key. */
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const UNITED_STATES = { center: [-98.5, 39.8] as [number, number], zoom: 3 };

/** A popup's content. Built as text nodes: names and addresses are typed by users. */
function details(location: MapLocation): HTMLElement {
  const box = document.createElement("div");
  box.style.color = "#1B2A45";
  const line = (text: string, bold = false) => {
    const element = document.createElement("div");
    element.textContent = text;
    if (bold) element.style.fontWeight = "600";
    box.append(element);
  };
  line(location.name, true);
  if (location.customer) line(location.customer);
  if (location.address) line(location.address);
  if (location.screens.length === 0) line("No player");
  for (const screen of location.screens) {
    line(`${screen.name}: ${screen.online ? "Online" : "Offline"}, seen ${screen.lastSeen}`);
  }
  return box;
}

/** The location chosen. A new object each time, so choosing it again shows it again. */
export type Selection = { id: string } | null;

export function LocationMap({
  locations,
  selection,
  onSelect,
}: {
  /** Only locations with a position. */
  locations: MapLocation[];
  selection: Selection;
  onSelect: (id: string) => void;
}) {
  const container = React.useRef<HTMLDivElement>(null);
  const [ready, setReady] = React.useState<{
    lib: typeof import("maplibre-gl");
    map: LibreMap;
  } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const flownTo = React.useRef<Selection>(null);

  React.useEffect(() => {
    let map: LibreMap | null = null;
    let gone = false;
    import("maplibre-gl")
      .then((module) => {
        if (gone || !container.current) return;
        const lib = (module.default ?? module) as typeof import("maplibre-gl");
        map = new lib.Map({ container: container.current, style: STYLE, ...UNITED_STATES });
        map.addControl(new lib.NavigationControl({ showCompass: false }));
        setReady({ lib, map });
      })
      // Old browsers and switched off graphics: the list still works.
      .catch(() => setFailed(true));
    return () => {
      gone = true;
      map?.remove();
    };
  }, []);

  React.useEffect(() => {
    if (!ready) return;
    const { lib, map } = ready;
    const placed: Marker[] = [];
    const bounds = new lib.LngLatBounds();
    for (const location of locations) {
      const at: [number, number] = [location.longitude!, location.latitude!];
      const marker = new lib.Marker({
        color: TONES[toneOf(location.online, location.offline)].color,
      })
        .setLngLat(at)
        .addTo(map);
      const element = marker.getElement();
      element.setAttribute("aria-label", location.name);
      element.setAttribute("role", "button");
      element.tabIndex = 0;
      element.style.cursor = "pointer";
      // Kept from the map, which would close the popup that this opens.
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        onSelect(location.id);
      });
      element.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(location.id);
      });
      placed.push(marker);
      bounds.extend(at);
    }
    if (locations.length > 0) map.fitBounds(bounds, { padding: 60, maxZoom: 12, duration: 0 });
    return () => {
      for (const marker of placed) marker.remove();
    };
  }, [ready, locations, onSelect]);

  React.useEffect(() => {
    const location = locations.find((candidate) => candidate.id === selection?.id);
    if (!ready || !location) return;
    const { lib, map } = ready;
    const at: [number, number] = [location.longitude!, location.latitude!];
    const popup = new lib.Popup({ offset: 30 })
      .setLngLat(at)
      .setDOMContent(details(location))
      .addTo(map);
    // Only when chosen: a search that redraws the pins does not move the map back.
    if (flownTo.current !== selection) {
      flownTo.current = selection;
      map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 13) });
    }
    return () => {
      popup.remove();
    };
  }, [ready, selection, locations]);

  if (failed) {
    return <p className="text-sm text-body">The map could not be shown in this browser.</p>;
  }
  return (
    <div
      ref={container}
      role="region"
      aria-label="Map of locations"
      className="h-[70vh] min-h-80 overflow-hidden rounded-lg border border-input"
    />
  );
}
