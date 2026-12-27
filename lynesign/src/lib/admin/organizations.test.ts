/**
 * The platform admin's view across organizations: only the platform team may read or
 * change anything here, and every input is treated as hostile.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import type { PlatformRole } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";
import { getAccessState } from "@/lib/access";
import {
  PAID_PLANS,
  changePlan,
  extendTrial,
  getOrganization,
  latestCappedTrialDate,
  listOrganizations,
  reactivateOrganization,
  suspendOrganization,
} from "@/lib/admin/organizations";

const authState: {
  user: { id: string; email: string; platformRole: PlatformRole | null } | null;
  /** Reads the role from the `User` row on every call, as the database session does. */
  readsRole: boolean;
} = { user: null, readsRole: false };
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => {
    const { user, readsRole } = authState;
    if (!user) return null;
    if (!readsRole) return { user };
    const { platformRole } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    return { user: { ...user, platformRole } };
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

const GIB = BigInt(1_073_741_824);

const trialOrg = (trialEndsAt = new Date(Date.now() + 7 * DAY_MS)) =>
  makeOrg({ subscription: { planKey: "TRIAL", status: "TRIALING", trialEndsAt } });

const subscriptionOf = (organizationId: string) =>
  prisma.subscription.findUnique({ where: { organizationId } });

/** The details of each entry logged against the organization, oldest first. */
const logged = async (organizationId: string) =>
  (await prisma.auditLog.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" } })).map(
    ({ metadata }) => metadata,
  );

async function signInAdmin(platformRole: PlatformRole = "OWNER") {
  const admin = await prisma.user.create({
    data: { email: `admin-${randomUUID()}@example.test`, platformRole },
  });
  authState.user = { id: admin.id, email: admin.email, platformRole };
  return admin;
}

/** Every export, each aimed at `id`. */
const calls = (id: string): [string, () => Promise<unknown>][] => [
  ["listOrganizations", () => listOrganizations()],
  ["getOrganization", () => getOrganization(id)],
  ["changePlan", () => changePlan(id, "STARTER", null)],
  ["extendTrial", () => extendTrial(id, day(30))],
  ["suspendOrganization", () => suspendOrganization(id)],
  ["reactivateOrganization", () => reactivateOrganization(id)],
];

beforeAll(seedPlans);
beforeEach(() => {
  authState.user = null;
  authState.readsRole = false;
});

describe("the guard", () => {
  async function expectAllRefused(reason: string, signIn: (ownerId: string) => void) {
    const end = new Date(Date.now() + 7 * DAY_MS);
    const { org, owner } = await trialOrg(end);
    const suspendedAt = new Date("2026-01-01T00:00:00Z");
    const { org: suspended } = await makeOrg({ suspendedAt });
    signIn(owner.id);

    for (const id of [org.id, suspended.id]) {
      for (const [name, call] of calls(id)) {
        await expect(call(), name).rejects.toThrow(reason);
      }
    }

    expect(await subscriptionOf(org.id)).toMatchObject({
      planKey: "TRIAL",
      status: "TRIALING",
      trialEndsAt: end,
    });
    expect(await subscriptionOf(suspended.id)).toBeNull();
    await expect(prisma.organization.findUnique({ where: { id: org.id } })).resolves.toMatchObject({
      suspendedAt: null,
    });
    await expect(prisma.organization.findUnique({ where: { id: suspended.id } })).resolves.toMatchObject({
      suspendedAt,
    });
    expect(await prisma.auditLog.count({ where: { organizationId: { in: [org.id, suspended.id] } } })).toBe(0);
  }

  it("answers not found to a signed-in normal user, and writes nothing", async () => {
    await expectAllRefused("NOT_FOUND", (ownerId) => {
      authState.user = { id: ownerId, email: "owner@example.test", platformRole: null };
    });
  });

  it("sends a signed-out visitor to sign in, and writes nothing", async () => {
    await expectAllRefused("REDIRECT:/login", () => {});
  });
});

describe("reading organizations", () => {
  it("counts screens, users and storage", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "Lobby" } });
    await prisma.screen.createMany({
      data: [new Date(), new Date(Date.now() - DAY_MS)].map((lastSeenAt, i) => ({
        organizationId: org.id,
        locationId: location.id,
        name: `Screen ${i}`,
        status: "ONLINE" as const,
        lastSeenAt,
      })),
    });
    const former = await prisma.user.create({ data: { email: `former-${randomUUID()}@example.test` } });
    await prisma.membership.create({
      data: { userId: former.id, organizationId: org.id, role: "VIEWER", status: "SUSPENDED" },
    });
    const asset = { organizationId: org.id, kind: "IMAGE" as const, name: "Asset" };
    await prisma.mediaAsset.createMany({
      data: [
        { ...asset, status: "READY", sizeBytes: BigInt(100) },
        { ...asset, status: "FAILED", sizeBytes: BigInt(1000) },
        { ...asset, status: "READY", sizeBytes: BigInt(1000), archivedAt: new Date() },
      ],
    });

    const row = (await listOrganizations()).find((r) => r.id === org.id);
    expect(row).toEqual({
      id: org.id,
      name: org.name,
      createdAt: org.createdAt,
      planKey: null,
      planName: null,
      freeReason: null,
      access: "active",
      trialEndsAt: null,
      screensOnline: 1,
      screensTotal: 2,
      users: 1,
      storageUsedBytes: BigInt(100),
      storageLimitBytes: GIB,
    });

    await prisma.mediaAsset.create({ data: { ...asset, status: "UPLOADING", sizeBytes: BigInt(5) } });
    await expect(getOrganization(org.id)).resolves.toMatchObject({
      screensOnline: 1,
      screensTotal: 2,
      users: 1,
      storageUsedBytes: BigInt(105),
    });
  });

  it("counts the screens a player has paired with, apart from the rest", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "Lobby" } });
    await prisma.screen.createMany({
      data: [
        { name: "Paired", status: "OFFLINE" as const, deviceTokenHash: randomUUID() },
        { name: "Never paired", status: "UNPAIRED" as const },
      ].map((screen) => ({ ...screen, organizationId: org.id, locationId: location.id })),
    });

    await expect(getOrganization(org.id)).resolves.toMatchObject({ screensTotal: 2, screensPaired: 1 });
  });

  it("lists the newest first, with the plan and access state", async () => {
    await signInAdmin();
    const trialEndsAt = new Date(Date.now() - 1000);
    const { org: ended } = await trialOrg(trialEndsAt);
    const { org: unlimited } = await makeOrg({
      subscription: { planKey: "ENTERPRISE", status: "ACTIVE" },
    });

    const rows = await listOrganizations();
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual([unlimited.id, ended.id]);
    expect(rows[0]).toMatchObject({ planName: "Enterprise", access: "active", storageLimitBytes: null });
    expect(rows[1]).toMatchObject({ planName: "Trial", access: "trialEnded", trialEndsAt });

    const before = new Date(trialEndsAt.getTime() - 1000);
    await expect(getOrganization(ended.id, before)).resolves.toMatchObject({ access: "active" });
  });

  it("returns one organization with its members", async () => {
    await signInAdmin();
    const { org, owner } = await trialOrg();
    const former = await prisma.user.create({
      data: { email: `former-${randomUUID()}@example.test`, name: "Former" },
    });
    await prisma.membership.create({
      data: { userId: former.id, organizationId: org.id, role: "VIEWER", status: "SUSPENDED" },
    });

    const detail = await getOrganization(org.id);
    expect(detail).toMatchObject({ id: org.id, onTrial: true, users: 1 });
    expect(detail.members).toEqual([
      { email: owner.email, name: null, role: "OWNER", status: "ACTIVE" },
      { email: former.email, name: "Former", role: "VIEWER", status: "SUSPENDED" },
    ]);

    const { org: bare } = await makeOrg();
    await expect(getOrganization(bare.id)).resolves.toMatchObject({ onTrial: false, planName: null });
  });
});

describe("changing an account", () => {
  it("creates the subscription when changing the plan of an organization without one", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await expect(changePlan(org.id, "STARTER", null)).resolves.toEqual({});
    expect(await subscriptionOf(org.id)).toMatchObject({
      planKey: "STARTER",
      status: "ACTIVE",
      trialEndsAt: null,
    });
  });

  it("turns a trial into a paid plan", async () => {
    await signInAdmin();
    const { org } = await trialOrg(new Date(Date.now() - 1000));
    for (const planKey of PAID_PLANS) {
      await expect(changePlan(org.id, planKey, null)).resolves.toEqual({});
      expect(await subscriptionOf(org.id)).toMatchObject({ planKey, status: "ACTIVE", trialEndsAt: null });
    }
    expect(await getAccessState(org.id)).toBe("active");
  });

  it("records the plan and status the organization came from", async () => {
    await signInAdmin();
    const { org } = await trialOrg();
    const { org: bare } = await makeOrg();
    await changePlan(org.id, "STARTER", null);
    await changePlan(org.id, "GROWTH", null);
    await changePlan(bare.id, "STARTER", null);

    const paying = { free: false, freeReason: null, previouslyFree: false };
    expect(await logged(org.id)).toEqual([
      { planKey: "STARTER", previousPlanKey: "TRIAL", previousStatus: "TRIALING", ...paying },
      { planKey: "GROWTH", previousPlanKey: "STARTER", previousStatus: "ACTIVE", ...paying },
    ]);
    expect(await logged(bare.id)).toEqual([
      { planKey: "STARTER", previousPlanKey: null, previousStatus: null, ...paying },
    ]);
  });

  it("refuses a plan that is not a paid one", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    for (const bad of ["TRIAL", "FREE", "", undefined, ["STARTER"]]) {
      expect(await changePlan(org.id, bad as never, null), String(bad)).toHaveProperty("error");
    }
    expect(await subscriptionOf(org.id)).toBeNull();
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });

  it("logs nothing when the plan and the reason are the ones it has", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await changePlan(org.id, "GROWTH", "Non-profit");

    await expect(changePlan(org.id, "GROWTH", " Non-profit ")).resolves.toEqual({});

    expect(await logged(org.id)).toHaveLength(1);
  });

  it("extends a trial to the end of the chosen day, ended or not", async () => {
    await signInAdmin();
    const { org } = await trialOrg(new Date(Date.now() - DAY_MS));
    const today = day(0);
    await expect(extendTrial(org.id, today)).resolves.toEqual({});
    expect((await subscriptionOf(org.id))!.trialEndsAt!.toISOString()).toBe(`${today}T23:59:59.999Z`);
    expect(await getAccessState(org.id)).toBe("active");
  });

  it("refuses a trial end that is past or not a date", async () => {
    await signInAdmin();
    const end = new Date(Date.now() + 7 * DAY_MS);
    const { org } = await trialOrg(end);
    const bad = [day(-1), "soon", "", "2027-02-31", "2027-13-01", "2027-1-5", `${day(3)}T00:00:00Z`, undefined, [day(3)]];
    for (const value of bad) {
      expect(await extendTrial(org.id, value as never), String(value)).toHaveProperty("error");
    }
    expect((await subscriptionOf(org.id))!.trialEndsAt).toEqual(end);
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });

  it("refuses to shorten a trial that is still running, saying when it ends", async () => {
    await signInAdmin();
    const end = new Date(`${day(10)}T12:00:00.000Z`);
    const { org } = await trialOrg(end);

    await expect(extendTrial(org.id, day(9))).resolves.toEqual({
      error: `The trial already runs until ${day(10)} (UTC). Choose that date or a later one.`,
    });
    expect((await subscriptionOf(org.id))!.trialEndsAt).toEqual(end);
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);

    await expect(extendTrial(org.id, day(10))).resolves.toEqual({});
    await expect(extendTrial(org.id, day(20))).resolves.toEqual({});
  });

  it("gives an end date to a trial that has none", async () => {
    await signInAdmin();
    const { org } = await makeOrg({ subscription: { planKey: "TRIAL", status: "TRIALING" } });

    await expect(extendTrial(org.id, day(5))).resolves.toEqual({});
  });

  it("extends only an organization that is on trial", async () => {
    await signInAdmin();
    const { org: paid } = await makeOrg({ subscription: { planKey: "GROWTH", status: "ACTIVE" } });
    const { org: bare } = await makeOrg();
    expect(await extendTrial(paid.id, day(30))).toHaveProperty("error");
    expect(await extendTrial(bare.id, day(30))).toHaveProperty("error");
    expect(await subscriptionOf(paid.id)).toMatchObject({ status: "ACTIVE", trialEndsAt: null });
    expect(await subscriptionOf(bare.id)).toBeNull();
    expect(await prisma.auditLog.count({ where: { organizationId: { in: [paid.id, bare.id] } } })).toBe(0);
  });

  it("suspends, reactivates, and records every change", async () => {
    const admin = await signInAdmin();
    const { org } = await makeOrg();
    const { org: trial } = await trialOrg();

    await expect(changePlan(org.id, "STARTER", null)).resolves.toEqual({});
    await expect(extendTrial(trial.id, day(30))).resolves.toEqual({});
    await expect(suspendOrganization(org.id)).resolves.toEqual({});
    expect(await getAccessState(org.id)).toBe("suspended");
    await expect(reactivateOrganization(org.id)).resolves.toEqual({});
    expect(await getAccessState(org.id)).toBe("active");

    const entries = await prisma.auditLog.findMany({
      where: { organizationId: { in: [org.id, trial.id] } },
    });
    expect(entries.map((e) => e.action).sort()).toEqual([
      "platform.org.reactivate",
      "platform.org.suspend",
      "platform.plan.change",
      "platform.trial.extend",
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        organizationId: entry.action === "platform.trial.extend" ? trial.id : org.id,
        actorType: "USER",
        actorId: admin.id,
        targetType: "Organization",
        targetId: entry.organizationId,
      });
    }
  });

  it("keeps the original date when suspending a suspended organization, and logs nothing", async () => {
    await signInAdmin();
    const suspendedAt = new Date("2026-01-01T00:00:00Z");
    const { org } = await makeOrg({ suspendedAt });
    await expect(suspendOrganization(org.id)).resolves.toEqual({});
    await expect(prisma.organization.findUnique({ where: { id: org.id } })).resolves.toMatchObject({
      suspendedAt,
    });
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });

  it("logs nothing when reactivating an active organization", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await expect(reactivateOrganization(org.id)).resolves.toEqual({});
    expect(await getAccessState(org.id)).toBe("active");
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });

  const trialEnd = new Date(Date.now() + 7 * DAY_MS);
  const suspension = new Date("2026-01-01T00:00:00Z");
  const onTrial = { planKey: "TRIAL", status: "TRIALING", trialEndsAt: trialEnd };

  it.each([
    ["a new subscription", () => makeOrg(), (id: string) => changePlan(id, "STARTER", null), null, null],
    ["a plan change", () => trialOrg(trialEnd), (id: string) => changePlan(id, "STARTER", null), onTrial, null],
    ["a trial extension", () => trialOrg(trialEnd), (id: string) => extendTrial(id, day(30)), onTrial, null],
    ["a suspension", () => makeOrg(), suspendOrganization, null, null],
    ["a reactivation", () => makeOrg({ suspendedAt: suspension }), reactivateOrganization, null, suspension],
  ])("does not keep %s it cannot record", async (_label, make, change, subscription, suspendedAt) => {
    const { org } = await make();
    // Postgres rejects a NUL byte in text, so with this admin id the log entry, and only it, fails.
    authState.user = { id: "admin\u0000", email: "admin@example.test", platformRole: "OWNER" };

    await expect(change(org.id)).rejects.toThrow();

    const stored = await subscriptionOf(org.id);
    if (subscription) expect(stored).toMatchObject(subscription);
    else expect(stored).toBeNull();
    await expect(prisma.organization.findUnique({ where: { id: org.id } })).resolves.toMatchObject({
      suspendedAt,
    });
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });

  it("answers not found for an id that names no organization, and changes none", async () => {
    await signInAdmin();
    const { org } = await trialOrg();
    // An id arrives from the client: `undefined` or a filter object must not
    // widen the query to every organization.
    for (const id of ["nope", "", undefined, null, { not: "nope" }]) {
      for (const [name, call] of calls(id as never)) {
        if (name === "listOrganizations") continue;
        await expect(call(), `${name} ${JSON.stringify(id)}`).rejects.toThrow("NOT_FOUND");
      }
    }
    expect(await prisma.organization.count({ where: { suspendedAt: null, id: org.id } })).toBe(1);
    expect(await subscriptionOf(org.id)).toMatchObject({ planKey: "TRIAL", status: "TRIALING" });
    expect(await prisma.auditLog.count({ where: { organizationId: org.id } })).toBe(0);
  });
});

describe("free accounts", () => {
  const REASON = "Registered non-profit";

  it("makes an account free with a trimmed reason", async () => {
    await signInAdmin();
    const { org } = await trialOrg();

    await expect(changePlan(org.id, "GROWTH", `  ${REASON}  `)).resolves.toEqual({});

    expect(await subscriptionOf(org.id)).toMatchObject({
      planKey: "GROWTH",
      status: "ACTIVE",
      trialEndsAt: null,
      freeReason: REASON,
    });
    await expect(getOrganization(org.id)).resolves.toMatchObject({ planKey: "GROWTH", freeReason: REASON });
  });

  it("keeps a free account free when its plan changes", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await changePlan(org.id, "GROWTH", REASON);

    await expect(changePlan(org.id, "STARTER", REASON)).resolves.toEqual({});

    expect(await subscriptionOf(org.id)).toMatchObject({ planKey: "STARTER", freeReason: REASON });
  });

  it("switching free off keeps the plan", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await changePlan(org.id, "GROWTH", REASON);

    await expect(changePlan(org.id, "GROWTH", null)).resolves.toEqual({});

    expect(await subscriptionOf(org.id)).toMatchObject({
      planKey: "GROWTH",
      status: "ACTIVE",
      trialEndsAt: null,
      freeReason: null,
    });
  });

  it("refuses a blank or long reason", async () => {
    await signInAdmin();
    const end = new Date(Date.now() + 7 * DAY_MS);
    const { org } = await trialOrg(end);

    for (const bad of ["", "   ", undefined, 7, [REASON]]) {
      await expect(changePlan(org.id, "GROWTH", bad as never), String(bad)).resolves.toEqual({
        error: "Say why this account is free.",
      });
    }
    await expect(changePlan(org.id, "GROWTH", "x".repeat(201))).resolves.toEqual({
      error: "Keep the reason to 200 characters or fewer.",
    });

    expect(await subscriptionOf(org.id)).toMatchObject({
      planKey: "TRIAL",
      status: "TRIALING",
      trialEndsAt: end,
      freeReason: null,
    });
    expect(await logged(org.id)).toEqual([]);

    // The limit counts what is kept, so the spaces around it do not.
    await expect(changePlan(org.id, "GROWTH", ` ${"x".repeat(200)} `)).resolves.toEqual({});
  });

  it("unblocks an ended trial but not a suspension", async () => {
    await signInAdmin();
    const { org: ended } = await trialOrg(new Date(Date.now() - 1000));
    const { org: suspended } = await makeOrg({ suspendedAt: new Date() });
    expect(await getAccessState(ended.id)).toBe("trialEnded");

    await changePlan(ended.id, "STARTER", REASON);
    await changePlan(suspended.id, "STARTER", REASON);

    expect(await getAccessState(ended.id)).toBe("active");
    expect(await getAccessState(suspended.id)).toBe("suspended");
  });

  it("logs whether the account is free, why, and whether it was before", async () => {
    await signInAdmin();
    const { org } = await makeOrg();
    await changePlan(org.id, "GROWTH", REASON);
    await changePlan(org.id, "GROWTH", "Charity");
    await changePlan(org.id, "GROWTH", null);

    expect(await logged(org.id)).toMatchObject([
      { free: true, freeReason: REASON, previouslyFree: false },
      { free: true, freeReason: "Charity", previouslyFree: true },
      { free: false, freeReason: null, previouslyFree: true },
    ]);
  });
});

describe("admin roles", () => {
  const FREE_REFUSED = { error: "Only an Owner can change a free account." };

  /** A date `days` after the last one a capped role may choose. */
  const pastCap = (days: number) =>
    new Date(Date.parse(latestCappedTrialDate(new Date())) + days * DAY_MS).toISOString().slice(0, 10);

  const freeOrg = async () => {
    const { org } = await makeOrg();
    await prisma.subscription.create({
      data: { organizationId: org.id, planKey: "GROWTH", status: "ACTIVE", freeReason: "Non-profit" },
    });
    return org;
  };

  /** The exports each role is refused. It may call all the others. */
  const REFUSED: [PlatformRole, string[]][] = [
    ["OWNER", []],
    ["MANAGER", []],
    ["SUPPORT", ["changePlan", "suspendOrganization", "reactivateOrganization"]],
  ];

  it.each(REFUSED)("each role may call only what its row allows: %s", async (role, refused) => {
    await signInAdmin(role);
    for (const [name] of calls("")) {
      // An organization of its own, on which the call has something to do.
      const { org } = await makeOrg({
        suspendedAt: name === "reactivateOrganization" ? new Date() : undefined,
        subscription: { planKey: "TRIAL", status: "TRIALING", trialEndsAt: new Date(Date.now() + DAY_MS) },
      });
      const call = new Map(calls(org.id)).get(name)!;
      const entries = () => prisma.auditLog.count({ where: { organizationId: org.id } });

      if (refused.includes(name)) {
        await expect(call(), name).rejects.toThrow("NOT_FOUND");
        expect(await entries(), name).toBe(0);
      } else {
        await expect(call(), name).resolves.not.toHaveProperty("error");
        expect(await entries(), name).toBe(/^(list|get)/.test(name) ? 0 : 1);
      }
    }
  });

  it("a manager cannot make an account free", async () => {
    await signInAdmin("MANAGER");
    const end = new Date(Date.now() + 7 * DAY_MS);
    const { org: trial } = await trialOrg(end);
    const { org: bare } = await makeOrg();

    for (const { id } of [trial, bare]) {
      await expect(changePlan(id, "GROWTH", "Charity")).resolves.toEqual(FREE_REFUSED);
      expect(await logged(id)).toEqual([]);
    }

    expect(await subscriptionOf(trial.id)).toMatchObject({
      planKey: "TRIAL",
      status: "TRIALING",
      trialEndsAt: end,
      freeReason: null,
    });
    expect(await subscriptionOf(bare.id)).toBeNull();
  });

  it("a manager cannot change or end a free account", async () => {
    await signInAdmin("MANAGER");
    const org = await freeOrg();
    const before = await subscriptionOf(org.id);

    for (const [planKey, reason] of [
      ["GROWTH", "Non-profit"],
      ["STARTER", "Non-profit"],
      ["GROWTH", "Charity"],
      ["GROWTH", null],
      ["STARTER", null],
    ] as const) {
      await expect(changePlan(org.id, planKey, reason), `${planKey} ${reason}`).resolves.toEqual(
        FREE_REFUSED,
      );
    }

    expect(await subscriptionOf(org.id)).toEqual(before);
    expect(await logged(org.id)).toEqual([]);
  });

  it("a manager does not undo an account made free while saving", async () => {
    await signInAdmin("MANAGER");
    const { org } = await makeOrg({ subscription: { planKey: "GROWTH", status: "ACTIVE" } });

    let save!: Promise<{ error?: string }>;
    await prisma.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { organizationId: org.id },
        data: { freeReason: "Non-profit" },
      });
      // Reads the row as it was, and can write only once this transaction ends.
      save = changePlan(org.id, "STARTER", null);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    await expect(save).resolves.toEqual(FREE_REFUSED);
    expect(await subscriptionOf(org.id)).toMatchObject({ planKey: "GROWTH", freeReason: "Non-profit" });
    expect(await logged(org.id)).toEqual([]);
  });

  it("gives the last capped trial date as 30 days from today in UTC", () => {
    expect(latestCappedTrialDate(new Date("2026-12-27T00:00:00.000Z"))).toBe("2027-01-26");
    expect(latestCappedTrialDate(new Date("2026-12-27T23:59:59.999Z"))).toBe("2027-01-26");
  });

  it.each(["SUPPORT", "MANAGER"] as const)(
    "support and manager can extend to the cap and no further: %s",
    async (role) => {
      await signInAdmin(role);
      const end = new Date(Date.now() + 7 * DAY_MS);
      const { org } = await trialOrg(end);
      const latest = latestCappedTrialDate(new Date());

      await expect(extendTrial(org.id, pastCap(1))).resolves.toEqual({
        error: `Choose a date no later than ${latest} (UTC).`,
      });
      expect((await subscriptionOf(org.id))!.trialEndsAt).toEqual(end);
      expect(await logged(org.id)).toEqual([]);

      await expect(extendTrial(org.id, latest)).resolves.toEqual({});
      expect(await logged(org.id)).toEqual([{ trialEndsAt: latest }]);
    },
  );

  it("the owner can extend past the cap", async () => {
    await signInAdmin();
    const { org } = await trialOrg();

    await expect(extendTrial(org.id, pastCap(335))).resolves.toEqual({});
    expect(await logged(org.id)).toEqual([{ trialEndsAt: pastCap(335) }]);
  });

  it("does not ask a capped role for a later date than it may choose", async () => {
    await signInAdmin("SUPPORT");
    const { org } = await trialOrg(new Date(`${pastCap(30)}T23:59:59.999Z`));

    await expect(extendTrial(org.id, day(5))).resolves.toEqual({
      error: `The trial already runs until ${pastCap(30)} (UTC).`,
    });
  });

  it("a lowered role is refused at once", async () => {
    const admin = await signInAdmin("MANAGER");
    authState.readsRole = true;
    const { org: first } = await makeOrg();
    const { org: second } = await makeOrg();
    await expect(suspendOrganization(first.id)).resolves.toEqual({});

    await prisma.user.update({ where: { id: admin.id }, data: { platformRole: "SUPPORT" } });

    await expect(suspendOrganization(second.id)).rejects.toThrow("NOT_FOUND");
    expect(await getAccessState(second.id)).toBe("active");
    expect(await logged(second.id)).toEqual([]);
  });
});
