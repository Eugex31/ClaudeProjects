"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Prisma, PlanKey, Role } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { takeActionTry, tooManyTries } from "@/lib/rate-limit";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  createCredentialsSession,
  getServerAuth,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { uniqueOrgSlug } from "@/lib/slug";
import { writeAudit } from "@/lib/audit";
import { sendMail } from "@/lib/email";
import { passwordResetEmail } from "@/lib/email/templates";
import { getPlanForOrg } from "@/lib/plan-limits";
import { ACTIVE_ORG_COOKIE } from "@/lib/auth/context";
import { endSupportVisit } from "@/lib/auth/support";
import { lockActiveOwners } from "@/lib/platform/lock";
import { signInSchema, signUpSchema, resetPasswordSchema } from "@/lib/validation/auth";
import {
  acceptInviteSchema,
  ALREADY_ON_TEAM,
  CUSTOMER_ACCOUNT_EXISTS,
  INVITATION_INVALID,
  TEAM_EMAIL_REFUSED,
} from "@/lib/validation/members";

const TRIAL_LENGTH_MS = 14 * 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

/** Same generic result for every sign-in failure, so a caller cannot tell an
 * unknown email from a wrong password from an account with no password set. */
const SIGN_IN_FAILED = { error: "That email or password is not correct." } as const;

/**
 * Registers a new account. Validates the form, then atomically creates the
 * `User`, their `Organization`, an `OWNER` `Membership`, and a trialing
 * `Subscription` in one transaction. A duplicate email is reported as a returned
 * error rather than thrown. On success the session cookie is set and the request
 * is redirected to the dashboard.
 */
export async function signUp(formData: FormData): Promise<{ error?: string }> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check your details." };
  }
  const { name, email, password, organizationName } = parsed.data;

  if (!(await takeActionTry("signUp"))) return { error: tooManyTries("signUp") };

  const slug = await uniqueOrgSlug(organizationName);
  const hashedPassword = await hashPassword(password);

  let userId: string;
  try {
    userId = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name,
          email: email.toLowerCase(),
          hashedPassword,
          emailVerified: new Date(),
        },
      });
      const org = await tx.organization.create({
        data: { name: organizationName, slug },
      });
      await tx.membership.create({
        data: { userId: user.id, organizationId: org.id, role: Role.OWNER },
      });
      await tx.subscription.create({
        data: {
          organizationId: org.id,
          planKey: PlanKey.TRIAL,
          status: "TRIALING",
          trialEndsAt: new Date(Date.now() + TRIAL_LENGTH_MS),
        },
      });
      return user.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { error: "An account with that email already exists." };
    }
    throw e;
  }

  await writeAudit({
    actorType: "USER",
    actorId: userId,
    action: "auth.signup",
    targetType: "User",
    targetId: userId,
  });

  const token = await createCredentialsSession(userId);
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions);

  redirect("/dashboard");
}

/**
 * Signs a user in with email and password. Every failure path returns the exact
 * same `SIGN_IN_FAILED` object with no thrown error, so the response cannot be
 * used to enumerate accounts. A correct password on an account flagged
 * `mustResetPassword` is bounced to the forced reset flow instead of getting a
 * session. On success: audit entry, `Session` row, session cookie, dashboard.
 */
export async function signInWithPassword(
  formData: FormData,
): Promise<{ error?: string }> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ...SIGN_IN_FAILED };

  const attempt = await takeActionTry("signIn");
  if (!attempt) return { error: tooManyTries("signIn") };

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
  });
  if (
    !user?.hashedPassword ||
    user.platformRemovedAt ||
    !(await verifyPassword(parsed.data.password, user.hashedPassword))
  ) {
    return { ...SIGN_IN_FAILED };
  }
  // Only wrong passwords count against an address that a whole office may share.
  attempt.giveBack();

  if (user.mustResetPassword) redirect("/forgot-password?forced=1");

  await writeAudit({
    actorType: "USER",
    actorId: user.id,
    action: "auth.signin",
    targetType: "User",
    targetId: user.id,
  });

  const token = await createCredentialsSession(user.id);
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions);

  redirect("/dashboard");
}

/**
 * Ends whatever is signed in in this browser: its `Session` row, so it cannot be
 * replayed, its cookies and any support visit.
 */
async function endBrowserSession(): Promise<void> {
  // Read while the session still exists, to log the end of a support visit.
  const session = await getServerAuth();
  const jar = await cookies();
  const sessionToken = jar.get(SESSION_COOKIE)?.value;
  if (sessionToken) {
    await prisma.session.deleteMany({ where: { sessionToken } });
  }
  jar.delete(SESSION_COOKIE);
  // The active-org cookie outlives the session by a year. On a shared browser
  // that leaks the last organization id to whoever signs in next, so it goes
  // with the session rather than lingering.
  jar.delete(ACTIVE_ORG_COOKIE);
  // Signing out ends a support visit.
  await endSupportVisit(session?.user ?? null);
}

/** Signs the current user out and returns to /login. */
export async function signOutAction(): Promise<void> {
  await endBrowserSession();
  redirect("/login");
}

/**
 * Starts a password reset. Always resolves to `{ ok: true }` with the same
 * shape whether or not the email is registered, so the response cannot confirm
 * an account. When the user does exist, a single-use `VerificationToken`
 * (1 hour TTL) is written and the reset link emailed. A removed team member gets
 * nothing.
 */
export async function requestPasswordReset(
  formData: FormData,
): Promise<{ ok: true } | { error: string }> {
  const parsed = signInSchema
    .pick({ email: true })
    .safeParse(Object.fromEntries(formData));

  if (parsed.success) {
    // Each one sends an email, so each one counts.
    if (!(await takeActionTry("passwordReset"))) return { error: tooManyTries("passwordReset") };
    const email = parsed.data.email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.platformRemovedAt) {
      const token = randomUUID();
      await prisma.verificationToken.create({
        data: {
          identifier: `pwreset:${email}`,
          token,
          expires: new Date(Date.now() + RESET_TOKEN_TTL_MS),
        },
      });
      const url = `${process.env.AUTH_URL}/reset-password?token=${token}&email=${encodeURIComponent(
        email,
      )}`;
      await sendMail({
        to: email,
        subject: "Reset your LyneSign password",
        html: passwordResetEmail(url),
      });
    }
  }

  return { ok: true };
}

/**
 * Completes a password reset. Verifies the token exists, matches the emailed
 * identifier, and has not expired; then in one transaction sets the new hash,
 * clears `mustResetPassword`, consumes the token, and deletes every `Session`
 * for the user so any existing login is invalidated. Redirects to /login on
 * success. The token only ever appears in the reset URL and is never logged.
 */
export async function resetPassword(
  formData: FormData,
): Promise<{ error?: string }> {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    if (first?.path[0] === "password") {
      return { error: first.message };
    }
    return { error: "That reset link is invalid or has expired." };
  }

  const { token, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const record = await prisma.verificationToken.findUnique({ where: { token } });
  if (
    !record ||
    record.identifier !== `pwreset:${email}` ||
    record.expires <= new Date()
  ) {
    return { error: "That reset link is invalid or has expired." };
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.platformRemovedAt) {
    return { error: "That reset link is invalid or has expired." };
  }

  const hashedPassword = await hashPassword(password);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { hashedPassword, mustResetPassword: false },
    }),
    prisma.verificationToken.delete({ where: { token } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);

  redirect("/login?reset=1");
}

const SEAT_LIMIT_REACHED =
  "This organization has reached its member limit. Contact an administrator.";

/** Rolls the accept transaction back when the org has no seat left. */
class SeatLimitReached extends Error {}

/**
 * Accepts an organization invitation identified by its opaque token.
 *
 * Rejects a token that does not exist, has already been accepted, or has
 * expired, with one generic message that never reveals whether the invited
 * email already had an account. When the email is new, a `User` is created from
 * the submitted name and password (min 12); when it already exists, those form
 * fields are ignored. An account on LyneSign's own team, present or removed, is
 * refused.
 *
 * Membership creation and marking the invite accepted happen in one
 * transaction; an existing membership is treated as success. The plan's seat
 * ceiling is re-checked inside that transaction, because the invitation may have
 * been issued when the org still had room: an over-cap accept creates nothing
 * and leaves the invitation open. The invitation being accepted is excluded from
 * the count -- it is the seat being claimed, not a second one.
 *
 * A pre-existing user flagged `mustResetPassword` becomes a member but gets no
 * session: they are bounced to the forced-reset flow, exactly as
 * `signInWithPassword` bounces them. Otherwise the session cookie is set and the
 * request is redirected to the dashboard.
 */
export async function acceptInvite(
  token: string,
  formData: FormData,
): Promise<{ error?: string }> {
  const invitation = await prisma.invitation.findUnique({
    where: { token },
    include: { invitedBy: { select: { platformRemovedAt: true } } },
  });
  // Removal cancels what a team member had sent. This refuses one that it missed.
  if (
    !invitation ||
    invitation.acceptedAt ||
    invitation.expiresAt <= new Date() ||
    invitation.invitedBy.platformRemovedAt
  ) {
    return { error: INVITATION_INVALID };
  }

  const email = invitation.email.toLowerCase();
  let user = await prisma.user.findUnique({ where: { email } });
  if (user?.platformRole) return { error: TEAM_EMAIL_REFUSED };

  if (!user) {
    const parsed = acceptInviteSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? "Check your details." };
    }
    const hashedPassword = await hashPassword(parsed.data.password);
    user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email,
        hashedPassword,
        emailVerified: new Date(),
      },
    });
  }

  const userId = user.id;
  const { organizationId, role, id: invitationId } = invitation;
  const plan = await getPlanForOrg(organizationId);

  try {
    await prisma.$transaction(async (tx) => {
      // Held until commit, so a removal of the sender comes wholly before or after this.
      const [sender] = await tx.$queryRaw<{ platformRemovedAt: Date | null }[]>`
        SELECT "platformRemovedAt" FROM "User"
        WHERE "id" = ${invitation.invitedByUserId}
        FOR SHARE
      `;
      if (sender.platformRemovedAt) throw new SenderRemoved();

      const existing = await tx.membership.findUnique({
        where: { userId_organizationId: { userId, organizationId } },
      });
      if (!existing) {
        // Counted on `tx` rather than through assertCanAddUser: this invitation
        // already holds a reserved seat, so counting it again would reject the
        // very accept it was issued for.
        if (plan.maxUsers !== null) {
          const [members, openInvites] = await Promise.all([
            tx.membership.count({ where: { organizationId, status: "ACTIVE" } }),
            tx.invitation.count({
              where: {
                organizationId,
                acceptedAt: null,
                expiresAt: { gt: new Date() },
                id: { not: invitationId },
              },
            }),
          ]);
          if (members + openInvites >= plan.maxUsers) throw new SeatLimitReached();
        }
        await tx.membership.create({
          data: { userId, organizationId, role },
        });
      }
      await tx.invitation.update({
        where: { id: invitationId },
        data: { acceptedAt: new Date() },
      });
    });
  } catch (e) {
    if (e instanceof SeatLimitReached) return { error: SEAT_LIMIT_REACHED };
    if (e instanceof SenderRemoved) return { error: INVITATION_INVALID };
    throw e;
  }

  await writeAudit({
    organizationId,
    actorType: "USER",
    actorId: userId,
    action: "member.acceptInvite",
    targetType: "Invitation",
    targetId: invitationId,
  });

  // Same gate as signInWithPassword: an account the platform has flagged for a
  // forced reset must not receive a session by any route, invitation included.
  if (user.mustResetPassword) redirect("/forgot-password?forced=1");

  const sessionToken = await createCredentialsSession(userId);
  (await cookies()).set(SESSION_COOKIE, sessionToken, sessionCookieOptions);

  redirect("/dashboard");
}

/** Rolls a customer accept back when its sender has been removed from the team. */
class SenderRemoved extends Error {}

/** Rolls the team accept transaction back, with the reason to give. */
class TeamInviteRefused extends Error {}

/**
 * Accepts an invitation to LyneSign's own team. Claiming the invitation and
 * writing the account happen in one transaction, so a link works once. A removed
 * person is restored under the account they had; an email that has since become a
 * customer's is refused. Whoever was signed in in this browser, often the Owner
 * who copied the link, is signed out first.
 */
export async function acceptTeamInvite(
  token: string,
  formData: FormData,
): Promise<{ error?: string }> {
  const invitation =
    typeof token === "string"
      ? await prisma.platformInvitation.findUnique({ where: { token } })
      : null;
  if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date()) {
    return { error: INVITATION_INVALID };
  }

  const parsed = acceptInviteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check your details." };
  }
  const hashedPassword = await hashPassword(parsed.data.password);
  const { id: invitationId, email, role } = invitation;

  let userId: string;
  try {
    userId = await prisma.$transaction(async (tx) => {
      // Waits for any change to the team in progress, and holds off the next one,
      // so an invite cannot miss the account written here.
      await lockActiveOwners(tx);
      // Claimed first, so a link accepted twice at once, or cancelled or replaced
      // since it was read, changes nothing.
      const claimed = await tx.platformInvitation.updateMany({
        where: { id: invitationId, token, acceptedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0) throw new TeamInviteRefused(INVITATION_INVALID);

      const account = {
        name: parsed.data.name,
        hashedPassword,
        emailVerified: new Date(),
        mustResetPassword: false,
        platformRole: role,
        platformRemovedAt: null,
      };
      const existing = await tx.user.findUnique({ where: { email } });
      if (!existing) return (await tx.user.create({ data: { email, ...account } })).id;
      if (!existing.platformRole) throw new TeamInviteRefused(CUSTOMER_ACCOUNT_EXISTS);
      if (!existing.platformRemovedAt) throw new TeamInviteRefused(ALREADY_ON_TEAM);

      await tx.user.update({ where: { id: existing.id }, data: account });
      // Nothing from before the removal comes back with the account.
      await tx.session.deleteMany({ where: { userId: existing.id } });
      await tx.verificationToken.deleteMany({ where: { identifier: `pwreset:${email}` } });
      await tx.invitation.deleteMany({ where: { invitedByUserId: existing.id, acceptedAt: null } });
      return existing.id;
    });
  } catch (e) {
    if (e instanceof TeamInviteRefused) return { error: e.message };
    // A customer registered the email between the lookup and the create.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { error: CUSTOMER_ACCOUNT_EXISTS };
    }
    throw e;
  }

  await writeAudit({
    actorType: "USER",
    actorId: userId,
    action: "team.accept",
    targetType: "PlatformInvitation",
    targetId: invitationId,
    metadata: { role },
  });

  await endBrowserSession();
  const sessionToken = await createCredentialsSession(userId);
  (await cookies()).set(SESSION_COOKIE, sessionToken, sessionCookieOptions);

  redirect("/admin");
}
