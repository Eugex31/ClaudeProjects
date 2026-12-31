import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NavSidebar } from "@/components/app/nav-sidebar";
import { NAV_ITEMS } from "@/lib/nav";

let pathname = "/locations/map";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

afterEach(cleanup);

const link = (name: string) => screen.getByRole("link", { name });
const marked = () =>
  screen
    .getAllByRole("link")
    .filter((element) => element.getAttribute("aria-current") === "page")
    .map((element) => element.textContent);

describe("Map under Locations", () => {
  it("sits right after Locations, set in from it", () => {
    render(<NavSidebar items={NAV_ITEMS} />);

    const names = screen.getAllByRole("link").map((element) => element.textContent);
    expect(names[names.indexOf("Locations") + 1]).toBe("Map");
    expect(link("Map").getAttribute("href")).toBe("/locations/map");
    expect(link("Map").className).toContain("ml-7");
    expect(link("Locations").className).not.toContain("ml-7");
  });

  it.each([
    ["/locations/map", "Map"],
    ["/locations", "Locations"],
  ])("on %s marks only %s", (path, name) => {
    pathname = path;
    render(<NavSidebar items={NAV_ITEMS} />);

    expect(marked()).toEqual([name]);
  });
});
