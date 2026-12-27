import { z } from "zod";
import type { PlatformRole, Role } from "@prisma/client";
import { ASSIGNABLE_ROLES } from "@/lib/rbac/roles";
import { PLATFORM_ROLE_LABELS } from "@/lib/platform/permissions";

// Refusals that more than one server action gives. LyneSign's own team and the
// customers keep separate accounts, both ways.
export const INVITATION_INVALID = "That invitation is invalid or has expired.";
export const TEAM_EMAIL_REFUSED = "That email cannot be invited.";
export const CUSTOMER_ACCOUNT_EXISTS = "That email already has a customer account.";
export const ALREADY_ON_TEAM = "That person is already on the team.";

/**
 * Fields for inviting someone to an organization. `role` is constrained to the
 * roles a member may actually hand out (never OWNER), so a tampered form cannot
 * escalate.
 */
export const inviteSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  role: z.enum(ASSIGNABLE_ROLES as [Role, ...Role[]], {
    message: "Choose a role from the list.",
  }),
});

/** A role on LyneSign's own team. */
export const platformRoleSchema = z.enum(
  Object.keys(PLATFORM_ROLE_LABELS) as [PlatformRole, ...PlatformRole[]],
  { message: "Choose a role from the list." },
);

/** Fields for inviting someone to LyneSign's own team. */
export const teamInviteSchema = z.object({
  email: z
    .string({ message: "Enter a valid email address." })
    .trim()
    .toLowerCase()
    .pipe(z.string().email("Enter a valid email address.")),
  role: platformRoleSchema,
});

/**
 * Fields collected when a brand-new user accepts an invitation. Ignored when the
 * invited email already has an account, except on a team invitation, which always
 * sets them.
 */
export const acceptInviteSchema = z.object({
  name: z.string().min(1, "Enter your name."),
  password: z.string().min(12, "Use at least 12 characters."),
});

export type InviteInput = z.infer<typeof inviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
