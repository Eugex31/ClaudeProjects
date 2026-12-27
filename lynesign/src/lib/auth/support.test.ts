/**
 * A support visit lets a platform admin act inside a customer's organization. It is
 * the one way past the membership check, so most of this is about who it does
 * not work for.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";
import {
  requireApiRole,
  requireOrg,
  requireRole,
  ACTIVE_ORG_COOKIE,
  SUPPORT_ORG_COOKIE,
} from "@/lib/auth/context";
import {
  openOrganizationAction,
  leaveOrganizationAction,
  visitedOrganizationAction,
} from "@/app/admin/actions";
import { switchOrg } from "@/app/(app)/settings/actions";
import { signOutAction } from "@/app/(auth)/actions";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import LocationsPage from "@/app/(app)/locations/page";

const jar = new Map<string, string>();
const setCookie = vi.fn<(name: string, value: string, options?: object) => void>((name, value) => {
  jar.set(name, value);
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: setCookie,
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));

type SignedIn = { id: string; email: string; platformRole: "OWNER" | null };
const authState: { user: SignedIn | null } = { user: null };
vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  getServerAuth: async () => (authState.user ? { user: authState.user } : null),
}));

/** Makes writing any entry whose action starts with this fail. */
const auditState: { failsFor: string | null } = { failsFor: null };
vi.mock("@/lib/audit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/audit")>();
  return {
    ...real,
    writeAudit: async (input: Parameters<typeof real.writeAudit>[0]) => {
      if (auditState.failsFor && input.action.startsWith(auditState.failsFor)) {
        throw new Error("audit is down");
      }
      return real.writeAudit(input);
    },
  };
});

const logError = vi.fn();
vi.mock("@/lib/logging", () => ({
  logger: { error: (...args: unknown[]) => logError(...args), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

function signIn(user: { id: string; email: string }, platformRole: "OWNER" | null = null) {
  authState.user = { id: user.id, email: user.email, platformRole };
}

/** A platform Owner who belongs to no organization, signed in. */
async function signInAdmin() {
  const admin = await prisma.user.create({
    data: { email: `admin-${crypto.randomUUID()}@example.test`, platformRole: "OWNER" },
  });
  signIn(admin, "OWNER");
  return admin;
}

/** The support entries written against an organization, oldest first. */
async function supportLog(organizationId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { organizationId, action: { startsWith: "support." } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(({ action, actorType, actorId, targetType, targetId }) => ({
    action,
    actorType,
    actorId,
    targetType,
    targetId,
  }));
}

/** Every support entry an admin has made, in any organization. */
async function supportActions(actorId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { actorId, action: { startsWith: "support." } },
  });
  return rows.map(({ action }) => action);
}

function entry(action: string, adminId: string, organizationId: string) {
  return {
    action,
    actorType: "USER",
    actorId: adminId,
    targetType: "Organization",
    targetId: organizationId,
  };
}

beforeAll(seedPlans);
beforeEach(() => {
  jar.clear();
  setCookie.mockClear();
  authState.user = null;
  auditState.failsFor = null;
  logError.mockClear();
});

describe("opening a customer's account", () => {
  it("sets a session cookie, logs the visit and lands on the dashboard", async () => {
    const { org } = await makeOrg();
    const admin = await signInAdmin();

    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(setCookie).toHaveBeenCalledWith(SUPPORT_ORG_COOKIE, org.id, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
    });
    expect(await supportLog(org.id)).toEqual([entry("support.open", admin.id, org.id)]);
  });

  it("secures the cookie by the scheme of AUTH_URL, as the session cookie is", async () => {
    const { org } = await makeOrg();
    await signInAdmin();
    const options = sessionCookieOptions as { secure: boolean };
    // A production build served over plain HTTP, then an https deployment.
    for (const [nodeEnv, secure] of [["production", false], ["development", true]] as const) {
      vi.stubEnv("NODE_ENV", nodeEnv);
      options.secure = secure;
      try {
        await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");
      } finally {
        vi.unstubAllEnvs();
        options.secure = false;
      }
      expect(setCookie).toHaveBeenLastCalledWith(
        SUPPORT_ORG_COOKIE,
        org.id,
        expect.objectContaining({ secure }),
      );
    }
  });

  it("lets an Owner act there as owner without becoming a member", async () => {
    const { org } = await makeOrg();
    const location = await prisma.location.create({
      data: { organizationId: org.id, name: "Theirs" },
    });
    const admin = await signInAdmin();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    const visit = { organizationId: org.id, role: "OWNER", supportVisit: true };
    await expect(requireOrg()).resolves.toMatchObject(visit);
    await expect(requireRole("screen.create")).resolves.toMatchObject(visit);
    await expect(requireApiRole("screen.view")).resolves.toMatchObject(visit);
    const { db } = await requireOrg();
    expect((await db.location.findMany()).map(({ id }) => id)).toEqual([location.id]);
    expect(await prisma.membership.count({ where: { userId: admin.id } })).toBe(0);
  });

  it("opens a blocked organization", async () => {
    const { org } = await makeOrg({ suspendedAt: new Date() });
    await signInAdmin();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    await expect(requireOrg()).resolves.toMatchObject({ organizationId: org.id });
    await expect(requireApiRole("screen.view")).resolves.toMatchObject({ organizationId: org.id });
  });

  it("answers not found for an organization that does not exist", async () => {
    await signInAdmin();
    await expect(openOrganizationAction("missing")).rejects.toThrow("NOT_FOUND");
    await expect(openOrganizationAction(undefined as never)).rejects.toThrow("NOT_FOUND");
    expect(jar.size).toBe(0);
  });

  it("starts no visit when it cannot be logged", async () => {
    const { org } = await makeOrg();
    await signInAdmin();
    auditState.failsFor = "support.open";

    await expect(openOrganizationAction(org.id)).rejects.toThrow("audit is down");
    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
  });
});

describe("leaving", () => {
  it("clears the cookie, logs it and returns to the organization's admin page", async () => {
    const { org } = await makeOrg();
    const admin = await signInAdmin();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    await expect(leaveOrganizationAction()).rejects.toThrow(
      `REDIRECT:/admin/organizations/${org.id}`,
    );

    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(await supportLog(org.id)).toEqual([
      entry("support.open", admin.id, org.id),
      entry("support.leave", admin.id, org.id),
    ]);
    await expect(requireOrg()).rejects.toThrow(/^REDIRECT:\/admin$/);
  });

  it("goes to the list when there is no visit, or its organization is gone", async () => {
    await signInAdmin();
    await expect(leaveOrganizationAction()).rejects.toThrow(/^REDIRECT:\/admin$/);

    jar.set(SUPPORT_ORG_COOKIE, "deleted-organization");
    await expect(leaveOrganizationAction()).rejects.toThrow(/^REDIRECT:\/admin$/);
    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
  });
});

describe("a platform admin who also belongs to an organization", () => {
  it("is in the visited one until the cookie goes", async () => {
    const { org: mine, owner } = await makeOrg();
    const { org: theirs } = await makeOrg();
    signIn(owner, "OWNER");
    jar.set(ACTIVE_ORG_COOKIE, mine.id);
    jar.set(SUPPORT_ORG_COOKIE, theirs.id);

    await expect(requireOrg()).resolves.toMatchObject({
      organizationId: theirs.id,
      supportVisit: true,
    });
    jar.delete(SUPPORT_ORG_COOKIE);
    await expect(requireOrg()).resolves.toMatchObject({
      organizationId: mine.id,
      supportVisit: false,
    });
  });

  it("stays in their own when the cookie names a deleted organization", async () => {
    const { org: mine, owner } = await makeOrg();
    signIn(owner, "OWNER");
    jar.set(SUPPORT_ORG_COOKIE, "deleted-organization");

    await expect(requireOrg()).resolves.toMatchObject({
      organizationId: mine.id,
      supportVisit: false,
    });
  });

  it("has nowhere to be when it names one and they belong to none", async () => {
    await signInAdmin();
    jar.set(SUPPORT_ORG_COOKIE, "deleted-organization");

    await expect(requireOrg()).rejects.toThrow(/^REDIRECT:\/admin$/);
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a platform admin with no organization and no visit", () => {
  it("is sent to /admin by the guards of pages and actions", async () => {
    await signInAdmin();
    await expect(requireOrg()).rejects.toThrow(/^REDIRECT:\/admin$/);
    await expect(requireRole("screen.create")).rejects.toThrow(/^REDIRECT:\/admin$/);
  });

  it("is sent there by a page itself, not only by the layout around it", async () => {
    await signInAdmin();
    await expect(LocationsPage()).rejects.toThrow(/^REDIRECT:\/admin$/);
  });

  it("is refused by route handlers with an error, not a redirect", async () => {
    await signInAdmin();
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a normal user", () => {
  it("stays in their own organization whatever the support cookie says", async () => {
    const { org: mine, owner } = await makeOrg();
    const { org: other } = await makeOrg();
    await prisma.membership.updateMany({ where: { userId: owner.id }, data: { role: "VIEWER" } });
    signIn(owner);
    jar.set(SUPPORT_ORG_COOKIE, other.id);
    jar.set(ACTIVE_ORG_COOKIE, other.id);

    const own = { organizationId: mine.id, role: "VIEWER", supportVisit: false };
    await expect(requireOrg()).resolves.toMatchObject(own);
    await expect(requireRole("screen.view")).resolves.toMatchObject(own);
    await expect(requireApiRole("screen.view")).resolves.toMatchObject(own);
    await expect(requireRole("screen.create")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("gets no organization from the cookie when they belong to none", async () => {
    const { org } = await makeOrg();
    const user = await prisma.user.create({
      data: { email: `lone-${crypto.randomUUID()}@example.test` },
    });
    signIn(user);
    jar.set(SUPPORT_ORG_COOKIE, org.id);

    await expect(requireOrg()).rejects.toMatchObject({ code: "not_found" });
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({ code: "not_found" });
  });

  it("is not let out of a block by the cookie", async () => {
    const { owner } = await makeOrg({ suspendedAt: new Date() });
    const { org: healthy } = await makeOrg();
    signIn(owner);
    jar.set(SUPPORT_ORG_COOKIE, healthy.id);

    await expect(requireOrg()).rejects.toThrow("REDIRECT:/blocked");
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({ code: "access_blocked" });
  });

  it("loses a visit with the platform role", async () => {
    const { org } = await makeOrg();
    const admin = await signInAdmin();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    signIn(admin);
    await expect(requireOrg()).rejects.toMatchObject({ code: "not_found" });
  });

  it("can neither open nor leave", async () => {
    const { owner } = await makeOrg();
    const { org: other } = await makeOrg();
    signIn(owner);

    await expect(openOrganizationAction(other.id)).rejects.toThrow("NOT_FOUND");
    expect(jar.size).toBe(0);
    jar.set(SUPPORT_ORG_COOKIE, other.id);
    await expect(leaveOrganizationAction()).rejects.toThrow("NOT_FOUND");
    expect(await supportLog(other.id)).toEqual([]);
  });

  it("is sent to sign in when signed out", async () => {
    const { org } = await makeOrg();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/login");
    await expect(leaveOrganizationAction()).rejects.toThrow("REDIRECT:/login");
    expect(jar.size).toBe(0);
  });
});

describe("ending a visit another way", () => {
  it("switching organization logs the leave and drops the cookie", async () => {
    const { org: mine, owner } = await makeOrg();
    const { org: theirs } = await makeOrg();
    signIn(owner, "OWNER");
    jar.set(SUPPORT_ORG_COOKIE, theirs.id);

    await expect(switchOrg(mine.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(await supportLog(theirs.id)).toEqual([entry("support.leave", owner.id, theirs.id)]);
    expect(await supportActions(owner.id)).toEqual(["support.leave"]);
  });

  it("signing out logs the leave and drops the cookie", async () => {
    const { org } = await makeOrg();
    const admin = await signInAdmin();
    jar.set(SUPPORT_ORG_COOKIE, org.id);

    await expect(signOutAction()).rejects.toThrow("REDIRECT:/login");

    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(await supportLog(org.id)).toEqual([entry("support.leave", admin.id, org.id)]);
  });

  it("opening a second account leaves the first", async () => {
    const { org: first } = await makeOrg();
    const { org: second } = await makeOrg();
    const admin = await signInAdmin();
    await expect(openOrganizationAction(first.id)).rejects.toThrow("REDIRECT:/dashboard");

    await expect(openOrganizationAction(second.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(jar.get(SUPPORT_ORG_COOKIE)).toBe(second.id);
    expect(await supportLog(first.id)).toEqual([
      entry("support.open", admin.id, first.id),
      entry("support.leave", admin.id, first.id),
    ]);
    expect(await supportLog(second.id)).toEqual([entry("support.open", admin.id, second.id)]);
  });

  it("opening the same account again is not leaving it", async () => {
    const { org } = await makeOrg();
    const admin = await signInAdmin();
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");
    await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(await supportActions(admin.id)).toEqual(["support.open", "support.open"]);
  });

  it("stays in the first account when the second cannot be logged", async () => {
    const { org: first } = await makeOrg();
    const { org: second } = await makeOrg();
    const admin = await signInAdmin();
    await expect(openOrganizationAction(first.id)).rejects.toThrow("REDIRECT:/dashboard");
    auditState.failsFor = "support.open";

    await expect(openOrganizationAction(second.id)).rejects.toThrow("audit is down");

    expect(jar.get(SUPPORT_ORG_COOKIE)).toBe(first.id);
    expect(await supportActions(admin.id)).toEqual(["support.open"]);
  });

  it("writes nothing when there was no visit", async () => {
    const { org: mine, owner } = await makeOrg();
    signIn(owner, "OWNER");

    await expect(switchOrg(mine.id)).rejects.toThrow("REDIRECT:/dashboard");
    await expect(leaveOrganizationAction()).rejects.toThrow(/^REDIRECT:\/admin$/);
    await expect(signOutAction()).rejects.toThrow("REDIRECT:/login");

    expect(await supportActions(owner.id)).toEqual([]);
  });

  it("writes nothing for a normal user who set the cookie by hand", async () => {
    const { org: mine, owner } = await makeOrg();
    const { org: other } = await makeOrg();
    signIn(owner);

    jar.set(SUPPORT_ORG_COOKIE, other.id);
    await expect(switchOrg(mine.id)).rejects.toThrow("REDIRECT:/dashboard");
    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);

    jar.set(SUPPORT_ORG_COOKIE, other.id);
    await expect(signOutAction()).rejects.toThrow("REDIRECT:/login");
    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);

    expect(await supportActions(owner.id)).toEqual([]);
  });
});

describe("when the leave cannot be logged", () => {
  beforeEach(() => {
    auditState.failsFor = "support.leave";
  });

  /** A platform admin, signed in with a stored session, inside a customer's account. */
  async function visiting() {
    const { org } = await makeOrg();
    const admin = await signInAdmin();
    jar.set(SUPPORT_ORG_COOKIE, org.id);
    return { org, admin };
  }

  it("leave still ends the visit, and says so in the server log", async () => {
    const { org } = await visiting();

    await expect(leaveOrganizationAction()).rejects.toThrow(
      `REDIRECT:/admin/organizations/${org.id}`,
    );

    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(logError).toHaveBeenCalledOnce();
  });

  it("sign out still signs out", async () => {
    const { admin } = await visiting();
    await prisma.session.create({
      data: {
        sessionToken: `token-${admin.id}`,
        userId: admin.id,
        expires: new Date(Date.now() + 60_000),
      },
    });
    jar.set(SESSION_COOKIE, `token-${admin.id}`);

    await expect(signOutAction()).rejects.toThrow("REDIRECT:/login");

    expect(jar.size).toBe(0);
    expect(await prisma.session.count({ where: { userId: admin.id } })).toBe(0);
  });

  it("switching organization still switches", async () => {
    const { org: mine, owner } = await makeOrg();
    const { org: theirs } = await makeOrg();
    signIn(owner, "OWNER");
    jar.set(SUPPORT_ORG_COOKIE, theirs.id);

    await expect(switchOrg(mine.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(jar.get(ACTIVE_ORG_COOKIE)).toBe(mine.id);
  });

  it("opening a second account still opens it", async () => {
    await visiting();
    const { org: second } = await makeOrg();

    await expect(openOrganizationAction(second.id)).rejects.toThrow("REDIRECT:/dashboard");

    expect(jar.get(SUPPORT_ORG_COOKIE)).toBe(second.id);
  });
});

describe("asking which account is open", () => {
  it("tells a platform admin, including when none is", async () => {
    const { org } = await makeOrg();
    await signInAdmin();
    await expect(visitedOrganizationAction()).resolves.toBeNull();

    jar.set(SUPPORT_ORG_COOKIE, org.id);
    await expect(visitedOrganizationAction()).resolves.toBe(org.id);
  });

  it("answers nobody else", async () => {
    const { org, owner } = await makeOrg();
    jar.set(SUPPORT_ORG_COOKIE, org.id);

    signIn(owner);
    await expect(visitedOrganizationAction()).rejects.toThrow("NOT_FOUND");
    authState.user = null;
    await expect(visitedOrganizationAction()).rejects.toThrow("REDIRECT:/login");
  });
});
