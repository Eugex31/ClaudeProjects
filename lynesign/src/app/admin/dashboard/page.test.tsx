import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AdminDashboardPage from "@/app/admin/dashboard/page";

const attention = vi.fn(async (): Promise<unknown[]> => []);
vi.mock("@/lib/platform/attention", () => ({ needsAttention: () => attention() }));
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

describe("what needs attention on the admin dashboard", () => {
  it("lists each problem with its Pi and what to do", async () => {
    attention.mockResolvedValueOnce([
      {
        deviceId: "d1",
        name: "LS-001",
        customer: "Acme",
        location: "Lobby",
        problem: "Power supply too weak",
        fix: "Replace the power adapter",
      },
    ]);

    render(await AdminDashboardPage());

    const row = screen.getByText("Power supply too weak").closest("tr")!;
    expect(row.textContent).toContain("Acme");
    expect(row.textContent).toContain("Replace the power adapter");
    expect(screen.getByRole("link", { name: "LS-001" }).getAttribute("href")).toBe(
      "/admin/devices/d1",
    );
    expect(screen.getByRole("heading", { name: "Needs attention (1)" })).toBeDefined();
  });

  it("says when there is nothing", async () => {
    render(await AdminDashboardPage());

    expect(screen.getByRole("heading", { name: "Needs attention" })).toBeDefined();
    expect(screen.getByText("Nothing needs attention.")).toBeDefined();
  });
});
