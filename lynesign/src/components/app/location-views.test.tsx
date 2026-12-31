import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocationViews } from "@/components/app/location-views";
import { NavSidebar } from "@/components/app/nav-sidebar";
import { NAV_ITEMS } from "@/lib/nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/locations/map" }));

afterEach(cleanup);

const link = (name: string) => screen.getByRole("link", { name });

describe("LocationViews", () => {
  it.each([
    ["list", "List View", "Map View"],
    ["map", "Map View", "List View"],
  ] as const)("on the %s marks %s", (view, on, off) => {
    render(<LocationViews base="/admin/locations" current={view} />);

    expect(link("List View").getAttribute("href")).toBe("/admin/locations");
    expect(link("Map View").getAttribute("href")).toBe("/admin/locations/map");
    expect(link(on).getAttribute("aria-current")).toBe("page");
    expect(link(off).getAttribute("aria-current")).toBeNull();
  });

  it("is where the map is found: the menu has Locations only, marked on the map too", () => {
    render(<NavSidebar items={NAV_ITEMS} />);

    expect(screen.queryByRole("link", { name: "Map" })).toBeNull();
    expect(link("Locations").getAttribute("aria-current")).toBe("page");
  });
});
