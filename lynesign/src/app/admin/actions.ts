"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import {
  changePlan,
  extendTrial,
  getOrganization,
  reactivateOrganization,
  suspendOrganization,
} from "@/lib/admin/organizations";
import { requirePlatform, supportOrgId, SUPPORT_ORG_COOKIE } from "@/lib/auth/context";
import { sessionCookieOptions } from "@/lib/auth/session";
import { endSupportVisit, logVisit } from "@/lib/auth/support";

/**
 * The platform admin's account changes and support visits. Each library function
 * calls `requirePlatform` and validates its own arguments.
 */
async function refreshed(change: Promise<{ error?: string }>): Promise<{ error?: string }> {
  const result = await change;
  revalidatePath("/admin", "layout");
  return result;
}

export async function changePlanAction(
  id: string,
  planKey: Parameters<typeof changePlan>[1],
  freeReason: Parameters<typeof changePlan>[2],
) {
  return refreshed(changePlan(id, planKey, freeReason));
}

export async function extendTrialAction(id: string, endDate: string) {
  return refreshed(extendTrial(id, endDate));
}

export async function suspendAction(id: string) {
  return refreshed(suspendOrganization(id));
}

export async function reactivateAction(id: string) {
  return refreshed(reactivateOrganization(id));
}

/**
 * Puts the admin inside a customer's account. The entry is written first, so no
 * visit starts without a record. The cookie lasts as long as the browser session.
 */
export async function openOrganizationAction(id: string) {
  const admin = await requirePlatform("org.open");
  const { id: organizationId } = await getOrganization(id);
  await logVisit(admin.id, organizationId, "support.open");
  // Opening another account leaves the one already open.
  if ((await supportOrgId(admin)) !== organizationId) await endSupportVisit(admin);
  (await cookies()).set(SUPPORT_ORG_COOKIE, organizationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: sessionCookieOptions.secure,
    path: "/",
  });
  redirect("/dashboard");
}

export async function leaveOrganizationAction() {
  const admin = await requirePlatform("org.open");
  const organizationId = await endSupportVisit(admin);
  redirect(organizationId ? `/admin/organizations/${organizationId}` : "/admin");
}

/** The account the visit is now for, so a tab can tell that its banner is out of date. */
export async function visitedOrganizationAction(): Promise<string | null> {
  return supportOrgId(await requirePlatform("org.open"));
}
