import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MapView } from "@/components/app/map-view";
import type { MapLocation } from "@/lib/map/types";

// The map itself needs a browser's graphics, so it is stood in for.
vi.mock("@/components/app/location-map", () => ({
  LocationMap: (props: { locations: MapLocation[]; selection: { id: string } | null }) => (
    <div data-testid="map">
      {props.locations.map((l) => l.id).join(",")}|{props.selection?.id ?? "none"}
    </div>
  ),
}));

afterEach(cleanup);

const location = (id: string, over: Partial<MapLocation>): MapLocation => ({
  id,
  name: id,
  customer: "Costa Signage Co",
  address: "",
  latitude: 29.7,
  longitude: -95.5,
  online: 0,
  offline: 0,
  screens: [],
  ...over,
});

const locations = [
  location("wash", { name: "Wash and Fold", address: "Houston, TX 77036", online: 2 }),
  location("cuts", { name: "Master Barbers", customer: "Barbers Inc", offline: 1 }),
  location("new", { name: "New Shop", latitude: null, longitude: null }),
];

const map = () => screen.getByTestId("map").textContent;
const search = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: text } });

describe("MapView", () => {
  it("counts the locations and screens, and puts on the map those with a position", () => {
    render(<MapView locations={locations} />);

    expect(screen.getByText("3 locations, 3 screens: 2 online, 1 offline")).toBeTruthy();
    expect(map()).toBe("wash,cuts|none");
    expect(screen.getByText("Not on the map")).toBeTruthy();
  });

  it.each([
    ["77036", "wash"],
    ["barbers", "cuts"],
    ["new shop", "new"],
  ])("searches the list and the map for %j", (text, id) => {
    render(<MapView locations={locations} />);
    search(text);

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(map()).toBe(id === "new" ? "|none" : `${id}|none`);
  });

  it("shows the chosen location on the map", () => {
    render(<MapView locations={locations} />);
    fireEvent.click(screen.getByRole("button", { name: /Master Barbers/ }));

    expect(map()).toBe("wash,cuts|cuts");
  });

  it("says when nothing matches", () => {
    render(<MapView locations={locations} />);
    search("zzz");

    expect(screen.getByText("No location matches.")).toBeTruthy();
  });
});
