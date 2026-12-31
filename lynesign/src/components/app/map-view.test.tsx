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
  address: "No address",
  warning: null,
  timeZone: "America/Chicago",
  hours: "All day",
  latitude: 29.7,
  longitude: -95.5,
  screens: 0,
  online: 0,
  offline: 0,
  unpaired: 0,
  players: [],
  ...over,
});

const locations = [
  location("wash", {
    name: "Wash and Fold",
    address: "Houston, TX 77036",
    hours: "Mon-Fri 9 AM-5 PM",
    screens: 3,
    online: 2,
    unpaired: 1,
  }),
  location("cuts", { name: "Master Barbers", customer: "Barbers Inc", screens: 1, offline: 1 }),
  location("new", { name: "New Shop", latitude: null, longitude: null }),
];

const map = () => screen.getByTestId("map").textContent;
const search = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: text } });

describe("MapView", () => {
  it("counts the locations and screens, and puts on the map those with a position", () => {
    render(<MapView locations={locations} />);

    expect(screen.getByText("3 locations, 4 screens: 2 online, 1 offline, 1 not paired")).toBeTruthy();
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

  it("says of each what the list says, the company first and in bold", () => {
    render(<MapView locations={[locations[0]]} />);

    const card = screen.getByRole("listitem");
    const lines = [...card.querySelectorAll("button > span > span")].map((l) => l.textContent);
    expect(lines).toEqual([
      "Costa Signage Co",
      "Wash and Fold",
      "Houston, TX 77036",
      "America/Chicago",
      "Working hours: Mon-Fri 9 AM-5 PM",
      "3 screens: 2 online, 0 offline, 1 not paired",
    ]);
    expect(screen.getByText("Costa Signage Co").className).toContain("font-semibold");
    expect(screen.getByText("Wash and Fold").className).not.toContain("font-semibold");
  });

  it("puts an organization's own location name in bold, with any warning", () => {
    const own = location("own", { customer: undefined, warning: "No weather: add a city and state" });
    render(<MapView locations={[own]} />);

    expect(screen.getByText("own").className).toContain("font-semibold");
    expect(screen.getByText("No weather: add a city and state")).toBeTruthy();
    expect(screen.getByText("No screens")).toBeTruthy();
  });

  it("says when nothing matches", () => {
    render(<MapView locations={locations} />);
    search("zzz");

    expect(screen.getByText("No location matches.")).toBeTruthy();
  });
});
