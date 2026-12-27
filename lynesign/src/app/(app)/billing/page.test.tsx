import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import BillingPage from "@/app/(app)/billing/page";

const findSubscriptionMock = vi.fn();
vi.mock("@/lib/db/root", () => ({
  prisma: { subscription: { findUnique: (args: unknown) => findSubscriptionMock(args) } },
}));
vi.mock("@/lib/auth/context", () => ({
  requireOrg: async () => ({
    organizationId: "o1",
    actor: { kind: "user", userId: "u1", isSuperAdmin: false, role: "OWNER" },
  }),
}));
vi.mock("@/lib/plan-limits", () => ({
  getUsageSummary: async () => ({
    screens: { used: 1, limit: 10 },
    users: { used: 1, limit: 10 },
    locations: { used: 1, limit: 10 },
    storage: { usedBytes: BigInt(0), limitBytes: null },
  }),
}));

async function drawnFor(freeReason: string | null) {
  findSubscriptionMock.mockResolvedValueOnce({ freeReason, plan: { name: "Growth" } });
  return render(await BillingPage());
}

describe("billing page", () => {
  it("says a free account is free, and never why", async () => {
    const view = await drawnFor("Registered non-profit");

    expect(screen.getByText("Growth, free")).toBeDefined();
    expect(view.container.textContent).not.toContain("Registered non-profit");
  });

  it("reads no more of the subscription than it shows", async () => {
    await drawnFor("Registered non-profit");

    expect(findSubscriptionMock).toHaveBeenLastCalledWith({
      where: { organizationId: "o1" },
      select: { freeReason: true, plan: { select: { name: true } } },
    });
  });

  it("names the plan alone for a paying account", async () => {
    await drawnFor(null);

    expect(screen.getByText("Growth")).toBeDefined();
  });
});
