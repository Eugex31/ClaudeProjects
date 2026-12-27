import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { PlatformRole } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

const mockCookieStore = { get: vi.fn(), set: vi.fn() };
vi.mock("next/headers", () => ({ cookies: async () => mockCookieStore }));
const authState: { user: { id: string; email: string; platformRole: PlatformRole | null } | null } = { user: null };
vi.mock("@/lib/auth/session", () => ({ getServerAuth: async () => (authState.user ? { user: authState.user } : null) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

beforeAll(seedPlans);
beforeEach(() => { mockCookieStore.get.mockReset(); authState.user = null; });

describe("auth context", () => {
  it("requireUser throws when signed out", async () => {
    const { requireUser } = await import("@/lib/auth/context");
    await expect(requireUser()).rejects.toThrow(/sign/i);
  });

  // A click inside the app renders the page without the layout around it, so the
  // pages and actions cannot count on the layout to send anyone to sign in.
  it("requireOrg and requireRole send a signed out request to /login", async () => {
    const { requireOrg, requireRole } = await import("@/lib/auth/context");
    await expect(requireOrg()).rejects.toThrow("REDIRECT:/login");
    await expect(requireRole("screen.create")).rejects.toThrow("REDIRECT:/login");
  });

  it("resolveActiveOrg rejects a cookie org the user is not a member of", async () => {
    const user = await prisma.user.create({ data: { email: `c-${Date.now()}@x.com` } });
    const mine = await prisma.organization.create({ data: { name: "Mine", slug: `mine-${Date.now()}` } });
    const other = await prisma.organization.create({ data: { name: "Other", slug: `other-${Date.now()}` } });
    await prisma.membership.create({ data: { userId: user.id, organizationId: mine.id, role: "OWNER" } });
    mockCookieStore.get.mockReturnValue({ value: other.id });
    authState.user = { id: user.id, email: user.email, platformRole: null };
    const { resolveActiveOrg } = await import("@/lib/auth/context");
    const res = await resolveActiveOrg(user.id);
    expect(res.organizationId).toBe(mine.id);
  });

  it("requireRole throws ForbiddenError for a VIEWER creating a screen", async () => {
    const user = await prisma.user.create({ data: { email: `v-${Date.now()}@x.com` } });
    const org = await prisma.organization.create({ data: { name: "V", slug: `v-${Date.now()}` } });
    await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: "VIEWER" } });
    mockCookieStore.get.mockReturnValue({ value: org.id });
    authState.user = { id: user.id, email: user.email, platformRole: null };
    const { requireRole } = await import("@/lib/auth/context");
    await expect(requireRole("screen.create")).rejects.toThrow(/permission/i);
  });
});

/** A team member who belongs to no organization, signed in. */
async function signInTeamMember(platformRole: PlatformRole) {
  const user = await prisma.user.create({
    data: { email: `team-${randomUUID()}@example.test`, platformRole },
  });
  authState.user = { id: user.id, email: user.email, platformRole };
  return user;
}

describe("a platform team member", () => {
  /** Opens a customer's account, as the support cookie does. */
  async function visit(organizationId: string) {
    const { SUPPORT_ORG_COOKIE } = await import("@/lib/auth/context");
    mockCookieStore.get.mockImplementation((name: string) =>
      name === SUPPORT_ORG_COOKIE ? { value: organizationId } : undefined,
    );
  }

  it.each([
    ["OWNER", "OWNER"],
    ["MANAGER", "ADMIN"],
    ["SUPPORT", "MANAGER"],
  ] as const)("a visit acts in the mapped customer role: %s as %s", async (platformRole, role) => {
    const { org } = await makeOrg();
    await signInTeamMember(platformRole);
    await visit(org.id);
    const { requireOrg } = await import("@/lib/auth/context");

    await expect(requireOrg()).resolves.toMatchObject({
      organizationId: org.id,
      role,
      actor: { role },
      supportVisit: true,
    });
  });

  it("a support visit cannot manage users", async () => {
    const { org } = await makeOrg();
    await visit(org.id);
    const { requireRole } = await import("@/lib/auth/context");

    await signInTeamMember("SUPPORT");
    await expect(requireRole("member.invite")).rejects.toMatchObject({ code: "forbidden" });

    await signInTeamMember("MANAGER");
    await expect(requireRole("member.invite")).resolves.toMatchObject({ organizationId: org.id });
  });

  it("the admin role gives nothing without a visit", async () => {
    const { org } = await makeOrg();
    const user = await signInTeamMember("OWNER");
    await prisma.membership.create({
      data: { userId: user.id, organizationId: org.id, role: "VIEWER" },
    });
    const { requireApiRole, requireOrg, requireRole } = await import("@/lib/auth/context");

    await expect(requireRole("screen.create")).rejects.toMatchObject({ code: "forbidden" });

    await prisma.organization.update({ where: { id: org.id }, data: { suspendedAt: new Date() } });
    await expect(requireOrg()).rejects.toThrow("REDIRECT:/blocked");
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({ code: "access_blocked" });
  });
});

describe("the session", () => {
  async function sessionUser(data: { platformRole?: PlatformRole; platformRemovedAt?: Date }) {
    const user = await prisma.user.create({
      data: { email: `s-${randomUUID()}@example.test`, ...data },
    });
    const { authConfig } = await import("@/lib/auth/config");
    const session = await authConfig.callbacks!.session!({ session: { user: {} }, user } as never);
    return session.user as { platformRole?: PlatformRole | null } | undefined;
  }

  it("carries the platform role", async () => {
    expect((await sessionUser({ platformRole: "MANAGER" }))?.platformRole).toBe("MANAGER");
    expect((await sessionUser({}))?.platformRole).toBeNull();
  });

  it("a removed person is signed out", async () => {
    expect(await sessionUser({ platformRole: "OWNER", platformRemovedAt: new Date() })).toBeUndefined();
  });
});
