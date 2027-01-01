import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AdminDashboardPage from "@/app/admin/dashboard/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/platform/fleet-dashboard", () => ({
  fleetDashboard: async () => ({
    online: 1,
    offline: 0,
    down: 0,
    inStock: 0,
    downNow: [],
    outages: [],
  }),
}));
vi.mock("@/lib/platform/exports", () => ({
  latestDayAnywhere: async () => "2026-12-31",
  exportChoices: async () => ({
    organizations: [{ id: "o1", name: "Acme" }],
    pis: [{ id: "d1", name: "LS-001" }],
  }),
}));

// By role: "Organization" and "Status" name a column's tick box as well.
const offered = (name: string) =>
  [...screen.getByRole<HTMLSelectElement>("combobox", { name }).options].map((o) => [
    o.value,
    o.text,
  ]);

describe("the admin dashboard's exports", () => {
  it("offers the Pis report by organization and status", async () => {
    render(await AdminDashboardPage());

    fireEvent.click(screen.getByRole("button", { name: "Export Pis" }));

    expect(offered("Organization")).toEqual([
      ["", "All organizations"],
      ["o1", "Acme"],
    ]);
    expect(offered("Status").map(([, text]) => text)).toEqual([
      "All statuses",
      "Online",
      "Offline",
      "Down",
      "Asleep",
      "In stock",
      "Retired",
    ]);
    expect(screen.getByRole("checkbox", { name: "Player version" })).toBeDefined();
  });

  it("offers the outages report by dates, organization and Pi", async () => {
    render(await AdminDashboardPage());

    fireEvent.click(screen.getByRole("button", { name: "Export outages" }));

    expect(screen.getByLabelText<HTMLInputElement>("To").value).toBe("2026-12-31");
    expect(screen.getByLabelText("From")).toBeDefined();
    expect(offered("Organization")).toHaveLength(2);
    expect(offered("Pi")).toEqual([
      ["", "All Pis"],
      ["d1", "LS-001"],
    ]);
    expect(screen.getByRole("checkbox", { name: "Minutes down" })).toBeDefined();
  });
});
