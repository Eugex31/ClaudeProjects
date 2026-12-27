/**
 * Organization fixtures. A `subscription` needs the `Plan` rows, so call
 * `seedPlans` first in a suite that resets the database.
 */

import type { Organization, PlanKey, SubscriptionStatus, User } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/root";

/** An organization with an ACTIVE `OWNER`, and no subscription unless one is given. */
export async function makeOrg(
  options: {
    suspendedAt?: Date;
    subscription?: { planKey: PlanKey; status: SubscriptionStatus; trialEndsAt?: Date } | null;
  } = {},
): Promise<{ org: Organization; owner: User }> {
  const id = randomUUID();
  const org = await prisma.organization.create({
    data: {
      name: "Test Org",
      slug: `org-${id}`,
      suspendedAt: options.suspendedAt,
      subscription: options.subscription ? { create: options.subscription } : undefined,
    },
  });
  const owner = await prisma.user.create({
    data: {
      email: `owner-${id}@example.test`,
      memberships: { create: { organizationId: org.id, role: "OWNER", status: "ACTIVE" } },
    },
  });
  return { org, owner };
}
