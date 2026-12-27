import { fireEvent, render, screen } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminOrganizationPage from "@/app/admin/organizations/[id]/page";
import type { AdminOrgDetail } from "@/lib/admin/organizations";

const getMock = vi.fn();
vi.mock("@/lib/admin/organizations", () => ({
  getOrganization: () => getMock(),
  latestCappedTrialDate: () => "2027-01-26",
}));
let platformRole: PlatformRole = "OWNER";
vi.mock("@/lib/auth/context", () => ({ requirePlatform: async () => ({ platformRole }) }));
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
  beforeEach(() => {
    platformRole = "OWNER";
  });

  const trialing: Partial<AdminOrgDetail> = { planKey: "TRIAL", planName: "Trial", onTrial: true };
  const trialDate = () => screen.getByLabelText("Trial ends on (UTC)");

  it("gives an Owner every control, with no limit on the trial date", async () => {
    render(await drawn(trialing));

    expect(freeBox()).toBeDefined();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeDefined();
    expect(trialDate().hasAttribute("max")).toBe(false);
  });

  it("gives a Manager no free box, and caps the trial date", async () => {
    platformRole = "MANAGER";
    render(await drawn(trialing));

    expect(screen.getByRole("combobox", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(trialDate().getAttribute("max")).toBe("2027-01-26");
  });

  it("gives Support the capped trial date only", async () => {
    platformRole = "SUPPORT";
    render(await drawn(trialing));

    expect(screen.queryByRole("combobox", { name: "Plan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
    expect(trialDate().getAttribute("max")).toBe("2027-01-26");
  });

  it("draws no Account section for Support when there is nothing to change", async () => {
    platformRole = "SUPPORT";
    render(await drawn());

    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open" })).toBeDefined();
  });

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
