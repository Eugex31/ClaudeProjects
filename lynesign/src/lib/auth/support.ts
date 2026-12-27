/**
 * The record of support visits, and the one way out of one. Not a `"use server"`
 * module: nothing here may be callable from a browser.
 */

import { cookies } from "next/headers";
import type { PlatformRole } from "@prisma/client";
import { writeAudit } from "@/lib/audit";
import { supportOrgId, SUPPORT_ORG_COOKIE } from "@/lib/auth/context";
import { logger } from "@/lib/logging";

/** Logged against the organization, where its members can see it. */
export async function logVisit(
  adminId: string,
  organizationId: string,
  action: "support.open" | "support.leave",
): Promise<void> {
  await writeAudit({
    organizationId,
    actorType: "USER",
    actorId: adminId,
    action,
    targetType: "Organization",
    targetId: organizationId,
  });
}

/**
 * Ends the visit in progress and logs it against the organization left, which it
 * returns. With no visit, or for anyone without a platform role, only the cookie goes
 * and nothing is written. The cookie goes before the entry and a failure is only
 * logged, so neither leaving nor signing out can be held up by the record.
 */
export async function endSupportVisit(
  user: { id: string; platformRole: PlatformRole | null } | null,
): Promise<string | null> {
  const jar = await cookies();
  let organizationId: string | null = null;
  try {
    if (user) organizationId = await supportOrgId(user);
    jar.delete(SUPPORT_ORG_COOKIE);
    if (user && organizationId) await logVisit(user.id, organizationId, "support.leave");
  } catch (err) {
    jar.delete(SUPPORT_ORG_COOKIE);
    logger.error(
      { err, adminId: user?.id, organizationId },
      "A support visit ended without its activity entry",
    );
  }
  return organizationId;
}
