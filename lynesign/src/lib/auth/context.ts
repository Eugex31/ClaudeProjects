/**
 * Server auth context for authenticated server actions and route handlers.
 *
 * `requireUser` resolves the signed-in user or refuses. `resolveActiveOrg` picks
 * which organization the request acts in: it reads the `lynesign_active_org`
 * cookie but never trusts it, validating the value against the user's own
 * `ACTIVE` `Membership` rows and falling back to their most recently joined
 * membership when the cookie names an org they do not belong to (or names
 * nothing). `requireOrg` bundles the user, the resolved org, its role, a
 * tenant-scoped `db` facade, and the RBAC `actor`. `requireRole` is `requireOrg`
 * plus a permission gate.
 *
 * The one exception to membership is a support visit: someone on LyneSign's own
 * team (a `platformRole`) who opened a customer's account carries
 * `lynesign_support_org`, and acts in that organization as the customer role
 * `VISIT_ROLE` gives theirs. The cookie means nothing for anyone else, and the
 * platform role gives nothing outside a visit.
 *
 * `requireOrg` and `requireRole` send a signed out request to `/login`.
 *
 * All of them refuse a blocked organization (suspended, or trial ended), except
 * during a support visit. Pages and server actions use `requireOrg` /
 * `requireRole`, which redirect to `/blocked`. Route handlers use
 * `requireApiRole`, which throws so `toProblem` can answer 403.
 *
 * A team member with no organization and no visit is sent to `/admin` by the
 * same two. Anyone else without one gets a `NotFoundError`.
 *
 * `requirePlatform` guards the platform admin area, which belongs to no
 * organization.
 */

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { PlatformRole, Role } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { getServerAuth, type SessionUser } from "@/lib/auth/session";
import { getAccessState } from "@/lib/access";
import { UnauthorizedError, NotFoundError, AccessBlockedError } from "@/lib/errors";
import { assertCan, type Actor } from "@/lib/rbac/can";
import type { Action } from "@/lib/rbac/policy";
import { platformCan, VISIT_ROLE, type PlatformPermission } from "@/lib/platform/permissions";

export const ACTIVE_ORG_COOKIE = "lynesign_active_org";
export const SUPPORT_ORG_COOKIE = "lynesign_support_org";

export async function requireUser() {
  const session = await getServerAuth();
  if (!session) throw new UnauthorizedError("Please sign in to continue.");
  return session.user;
}

/**
 * The signed-in team member, when their role has `permission`. A signed-out
 * visitor is sent to sign in; anyone else is told there is nothing here.
 */
export async function requirePlatform(
  permission: PlatformPermission,
): Promise<SessionUser & { platformRole: PlatformRole }> {
  const session = await getServerAuth();
  if (!session) redirect("/login");
  const { platformRole } = session.user;
  if (!platformRole || !platformCan(platformRole, permission)) notFound();
  return { ...session.user, platformRole };
}

export async function resolveActiveOrg(
  userId: string,
): Promise<{ organizationId: string; role: Role }> {
  const memberships = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
  });
  if (memberships.length === 0) {
    throw new NotFoundError("You are not a member of any organization yet.");
  }

  // The cookie is a hint, never an authorization. It only counts when it names
  // one of this user's own active memberships; otherwise fall back to the most
  // recently joined one.
  const cookieOrg = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const chosen = memberships.find((m) => m.organizationId === cookieOrg) ?? memberships[0];
  return { organizationId: chosen.organizationId, role: chosen.role };
}

/** The organizations the user can act in, newest membership first. */
export async function listActiveOrgs(userId: string): Promise<{ id: string; name: string }[]> {
  const memberships = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    include: { organization: true },
  });
  return memberships.map((m) => ({ id: m.organization.id, name: m.organization.name }));
}

/**
 * The organization a team member is visiting, or null. The platform role comes
 * from the session, which reads it from the database on every request, and the
 * organization has to exist. Anyone else gets null whatever their cookies say.
 */
export async function supportOrgId(user: {
  platformRole: PlatformRole | null;
}): Promise<string | null> {
  if (!user.platformRole) return null;
  const id = (await cookies()).get(SUPPORT_ORG_COOKIE)?.value;
  if (!id) return null;
  const org = await prisma.organization.findUnique({ where: { id }, select: { id: true } });
  return org?.id ?? null;
}

/** The request's context, and whether it must be refused. Enforces nothing. */
async function loadContext() {
  const user = await requireUser();
  const visited = await supportOrgId(user);
  // Only someone with a platform role is visiting anything.
  const { organizationId, role } =
    visited && user.platformRole
      ? { organizationId: visited, role: VISIT_ROLE[user.platformRole] }
      : await resolveActiveOrg(user.id);
  const actor: Actor = { kind: "user", userId: user.id, role };
  const supportVisit = visited !== null;
  const blocked = !supportVisit && (await getAccessState(organizationId)) !== "active";
  return {
    ctx: { user, organizationId, role, db: forOrg(organizationId), actor, supportVisit },
    blocked,
  };
}

export async function requireOrg() {
  let loaded: Awaited<ReturnType<typeof loadContext>>;
  try {
    loaded = await loadContext();
  } catch (err) {
    // Redirected here, not in the layout, because a page and an action meet these
    // on their own: a click inside the app renders the page without its layout.
    if (err instanceof UnauthorizedError) redirect("/login");
    // A team member need not belong to any organization.
    if (err instanceof NotFoundError && (await requireUser()).platformRole) redirect("/admin");
    throw err;
  }
  if (loaded.blocked) redirect("/blocked");
  return loaded.ctx;
}

export async function requireRole(action: Action) {
  const ctx = await requireOrg();
  assertCan(ctx.actor, action);
  return ctx;
}

/** `requireRole` for route handlers: a blocked organization gets an error, not a redirect. */
export async function requireApiRole(action: Action) {
  const { ctx, blocked } = await loadContext();
  if (blocked) {
    throw new AccessBlockedError("This account is blocked. Contact LyneSign to continue.");
  }
  assertCan(ctx.actor, action);
  return ctx;
}
