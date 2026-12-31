/**
 * A suspended organization, or one whose trial has ended, is refused by every
 * page, server action and preview route. A platform admin's support visit never is.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";
import {
  requireApiRole,
  requireOrg,
  requireRole,
  listActiveOrgs,
  SUPPORT_ORG_COOKIE,
} from "@/lib/auth/context";

const authState: { user: { id: string; email: string; platformRole: "OWNER" | null } | null } = { user: null };
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => (authState.user ? { user: authState.user } : null),
}));
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

function signIn(user: { id: string; email: string }, platformRole: "OWNER" | null = null) {
  authState.user = { id: user.id, email: user.email, platformRole };
}

const suspendedOrg = () => makeOrg({ suspendedAt: new Date() });
const endedTrialOrg = () =>
  makeOrg({
    subscription: { planKey: "TRIAL", status: "TRIALING", trialEndsAt: new Date(Date.now() - 1000) },
  });

function locationForm() {
  const form = new FormData();
  form.set("name", "Lobby");
  form.set("region", "outside");
  form.set("timeZone", "Europe/London");
  return form;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(seedPlans);
beforeEach(() => {
  authState.user = null;
  jar.clear();
});

describe.each([
  ["a suspended organization", suspendedOrg],
  ["an ended trial", endedTrialOrg],
])("%s", (_label, makeBlocked) => {
  it("redirects pages and actions to /blocked", async () => {
    const { owner } = await makeBlocked();
    signIn(owner);
    await expect(requireOrg()).rejects.toThrow("REDIRECT:/blocked");
    await expect(requireRole("screen.create")).rejects.toThrow("REDIRECT:/blocked");
  });

  it("refuses route handlers with a 403 error", async () => {
    const { owner } = await makeBlocked();
    signIn(owner);
    await expect(requireApiRole("screen.view")).rejects.toMatchObject({
      httpStatus: 403,
      code: "access_blocked",
    });
  });

  it("lets a platform admin's support visit in", async () => {
    const { org, owner } = await makeBlocked();
    signIn(owner, "OWNER");
    jar.set(SUPPORT_ORG_COOKIE, org.id);
    await expect(requireOrg()).resolves.toMatchObject({ organizationId: org.id });
    await expect(requireRole("screen.create")).resolves.toMatchObject({ organizationId: org.id });
    await expect(requireApiRole("screen.view")).resolves.toMatchObject({ organizationId: org.id });
  });
});

describe("an active organization", () => {
  it("passes, with the permission check still applied", async () => {
    const { org, owner } = await makeOrg();
    signIn(owner);
    await expect(requireApiRole("screen.view")).resolves.toMatchObject({ organizationId: org.id });

    await prisma.membership.updateMany({ where: { userId: owner.id }, data: { role: "VIEWER" } });
    await expect(requireApiRole("screen.create")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lists only the user's active memberships", async () => {
    const { org, owner } = await makeOrg();
    const { org: left } = await makeOrg();
    await prisma.membership.create({
      data: { userId: owner.id, organizationId: left.id, role: "VIEWER", status: "SUSPENDED" },
    });
    await expect(listActiveOrgs(owner.id)).resolves.toEqual([{ id: org.id, name: org.name }]);
  });
});

describe("a server action", () => {
  it("changes nothing for a suspended organization", async () => {
    const { createLocation } = await import("@/app/(app)/locations/actions");
    const { org, owner } = await suspendedOrg();
    signIn(owner);
    await expect(createLocation(org.id, locationForm())).rejects.toThrow("REDIRECT:/blocked");
    expect(await prisma.location.count({ where: { organizationId: org.id } })).toBe(0);
  });

  it("writes the same form for an active organization", async () => {
    const { createLocation } = await import("@/app/(app)/locations/actions");
    const { org, owner } = await makeOrg();
    signIn(owner);
    await expect(createLocation(org.id, locationForm())).resolves.toEqual({});
    expect(await prisma.location.count({ where: { organizationId: org.id } })).toBe(1);
  });
});

describe("preview routes", () => {
  it.each([
    ["media url", () => import("@/app/api/media/[id]/url/route")],
    ["campaign preview", () => import("@/app/api/campaigns/[id]/preview/route")],
    ["canvas preview", () => import("@/app/api/canvas/[id]/preview/route")],
    ["playlist preview", () => import("@/app/api/playlists/[id]/preview/route")],
    ["screen preview", () => import("@/app/api/screens/[id]/preview/route")],
  ])("%s answers 403 for a suspended organization", async (_label, load) => {
    const { GET } = await load();
    const { owner } = await suspendedOrg();
    signIn(owner);
    const res = await GET(new Request("http://x/api"), params("missing"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ type: "access_blocked" });
  });

  it("hands out a media url to an active organization", async () => {
    const { GET } = await import("@/app/api/media/[id]/url/route");
    const { org, owner } = await makeOrg();
    const asset = await prisma.mediaAsset.create({
      data: {
        organizationId: org.id,
        kind: "WEB",
        status: "READY",
        name: "Page",
        url: "https://example.test/",
        sizeBytes: BigInt(0),
      },
    });
    signIn(owner);
    const res = await GET(new Request("http://x/api"), params(asset.id));
    expect(res.status).toBe(200);
  });
});
