/**
 * What a super admin does inside an account is logged under their own id, and the
 * customer has never heard of them. Recent activity marks those entries.
 */

import { randomUUID } from "node:crypto";
import type { AuditActorType } from "@prisma/client";
import { beforeAll, describe, it, expect } from "vitest";

import { getDashboardData } from "@/lib/dashboard";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

beforeAll(seedPlans);

const growth = { subscription: { planKey: "GROWTH", status: "ACTIVE" } } as const;

function makeSuperAdmin() {
  return prisma.user.create({
    data: { email: `admin-${randomUUID()}@example.test`, isSuperAdmin: true },
  });
}

/** Logs one entry by the actor and answers how the dashboard marks it. */
async function bySupport(
  organizationId: string,
  actorId: string | null,
  actorType: AuditActorType = "USER",
): Promise<boolean | undefined> {
  const { id } = await prisma.auditLog.create({
    data: { organizationId, actorType, actorId, action: "location.create", targetType: "Location" },
  });
  const { recentActivity } = await getDashboardData(organizationId);
  return recentActivity.find((item) => item.id === id)?.bySupport;
}

describe("recent activity by LyneSign support", () => {
  it("marks an entry by a super admin who is not a member", async () => {
    const { org } = await makeOrg(growth);
    const admin = await makeSuperAdmin();

    expect(await bySupport(org.id, admin.id)).toBe(true);
  });

  it("looks at membership of this organization only", async () => {
    const { org } = await makeOrg(growth);
    const { org: other } = await makeOrg(growth);
    const admin = await makeSuperAdmin();
    await prisma.membership.create({
      data: { userId: admin.id, organizationId: other.id, role: "OWNER" },
    });

    expect(await bySupport(org.id, admin.id)).toBe(true);
    expect(await bySupport(other.id, admin.id)).toBe(false);
  });

  it("does not mark a member", async () => {
    const { org, owner } = await makeOrg(growth);

    expect(await bySupport(org.id, owner.id)).toBe(false);
  });

  it("does not mark someone who has left and is not a super admin", async () => {
    const { org } = await makeOrg(growth);
    const { owner: stranger } = await makeOrg(growth);

    expect(await bySupport(org.id, stranger.id)).toBe(false);
  });

  it("does not mark a screen or the system", async () => {
    const { org } = await makeOrg(growth);

    expect(await bySupport(org.id, `screen-${randomUUID()}`, "SCREEN")).toBe(false);
    expect(await bySupport(org.id, null, "SYSTEM")).toBe(false);
  });
});
