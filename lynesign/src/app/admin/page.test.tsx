import { render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import AdminOrganizationsPage from "@/app/admin/page";
import type { AdminOrgRow } from "@/lib/admin/organizations";

const listMock = vi.fn();
vi.mock("@/lib/admin/organizations", () => ({ listOrganizations: () => listMock() }));

const paying: AdminOrgRow = {
  id: "o1",
  name: "Acme",
  createdAt: new Date("2026-12-01T12:00:00.000Z"),
  planKey: "GROWTH",
  planName: "Growth",
  freeReason: null,
  access: "active",
  trialEndsAt: null,
  screensOnline: 0,
  screensTotal: 0,
  users: 1,
  storageUsedBytes: BigInt(0),
  storageLimitBytes: null,
};

describe("admin organization list", () => {
  it("gives the reason a column even when the first account is a paying one", async () => {
    listMock.mockResolvedValueOnce([
      paying,
      { ...paying, id: "o2", name: "Food Bank", freeReason: "Non-profit" },
    ]);
    render(await AdminOrganizationsPage());

    const [header, ...rows] = screen.getAllByRole("row");
    const columns = within(header).getAllByRole("columnheader").map((cell) => cell.textContent);
    const cells = rows.map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

    expect(columns.at(-1)).toBe("Free because");
    expect(cells.map((row) => row.length)).toEqual([columns.length, columns.length]);
    expect(cells.map((row) => row.at(-1))).toEqual(["", "Non-profit"]);
    expect(cells[1][columns.indexOf("Plan")]).toBe("Growth (free)");
  });
});
