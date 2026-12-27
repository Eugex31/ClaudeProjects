import { prisma } from "@/lib/db/root";
import { accessState, type AccessState } from "./state";

export { accessState, type AccessState };

/** `accessState` for a stored organization. */
export async function getAccessState(organizationId: string, now: Date = new Date()): Promise<AccessState> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { suspendedAt: true, subscription: { select: { status: true, trialEndsAt: true } } },
  });
  return accessState(org, org.subscription, now);
}
