"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PlatformRole } from "@prisma/client";

import { requirePlatform } from "@/lib/auth/context";
import {
  cancelInvitation,
  changeTeamRole,
  inviteTeamMember,
  listInvitedCustomers,
  removeTeamMember,
} from "@/lib/platform/team";

/**
 * The Owner's changes to LyneSign's team. Each library function calls
 * `requirePlatform` and validates its own arguments.
 */
async function refreshed<T extends { error?: string }>(change: Promise<T>): Promise<T> {
  const result = await change;
  revalidatePath("/admin", "layout");
  return result;
}

export async function inviteTeamMemberAction(email: string, role: PlatformRole) {
  return refreshed(inviteTeamMember(email, role));
}

export async function cancelInvitationAction(id: string) {
  return refreshed(cancelInvitation(id));
}

export async function changeTeamRoleAction(userId: string, role: PlatformRole) {
  const caller = await requirePlatform("team.manage");
  const result = await refreshed(changeTeamRole(userId, role));
  // The team page is not found for anyone but an Owner.
  if (!result.error && userId === caller.id && role !== "OWNER") redirect("/admin");
  return result;
}

export async function removeTeamMemberAction(userId: string) {
  return refreshed(removeTeamMember(userId));
}

export async function invitedCustomersAction(userId: string) {
  return listInvitedCustomers(userId);
}
