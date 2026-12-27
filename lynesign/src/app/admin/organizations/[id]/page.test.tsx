import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import AdminOrganizationPage from "@/app/admin/organizations/[id]/page";
import type { AdminOrgDetail } from "@/lib/admin/organizations";

const getMock = vi.fn();
vi.mock("@/lib/admin/organizations", () => ({ getOrganization: () => getMock() }));
vi.mock("@/app/admin/actions", () => ({ openOrganizationAction: vi.fn() }));

const paying: AdminOrgDetail = {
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
  onTrial: false,
  screensPaired: 0,
  members: [],
};

/** The page as a refresh draws it, with these values stored. */
async function drawn(stored: Partial<AdminOrgDetail> = {}) {
  getMock.mockResolvedValueOnce({ ...paying, ...stored });
  return AdminOrganizationPage({ params: Promise.resolve({ id: "o1" }) });
}

const freeBox = () => screen.getByRole("checkbox", { name: "Free (100% discount)" });
const reason = () => screen.getByLabelText("Reason") as HTMLInputElement;

describe("admin organization page", () => {
  it("shows the stored account again when it was changed elsewhere", async () => {
    const view = render(await drawn());

    view.rerender(await drawn({ freeReason: "Non-profit" }));
    expect(freeBox().getAttribute("aria-checked")).toBe("true");
    expect(reason().value).toBe("Non-profit");

    view.rerender(await drawn({ freeReason: "Non-profit", planKey: "STARTER", planName: "Starter" }));
    expect(screen.getByRole("combobox", { name: "Plan" }).textContent).toContain("Starter");
  });

  it("keeps what is being typed while the stored account is the same", async () => {
    const view = render(await drawn());
    fireEvent.click(freeBox());
    fireEvent.change(reason(), { target: { value: "Food bank" } });

    view.rerender(await drawn({ access: "suspended" }));

    expect(reason().value).toBe("Food bank");
  });
});
