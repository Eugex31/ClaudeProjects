import { describe, it, expect, vi } from "vitest";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { assertCan } from "@/lib/rbac/can";
import type { Action } from "@/lib/rbac/policy";
import type { Role } from "@prisma/client";
import type { ReactElement } from "react";

const ctx: {
  user: { id: string; email: string; platformRole: null };
  organizationId: string;
  role: "MANAGER";
  actor: { kind: "user"; userId: string; role: Role };
  db: ReturnType<typeof forOrg>;
} = {
  user: { id: "", email: "", platformRole: null },
  organizationId: "",
  role: "MANAGER",
  actor: { kind: "user", userId: "u1", role: "MANAGER" },
  db: {} as never,
};
vi.mock("@/lib/auth/context", () => ({
  requireRole: async (action: Action) => {
    assertCan(ctx.actor, action);
    return ctx;
  },
  requireOrg: async () => ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

describe("createLocation", () => {
  it("creates a location scoped to the active org", async () => {
    const org = await prisma.organization.create({ data: { name: "Loc", slug: `loc-${Date.now()}` } });
    await prisma.subscription.create({ data: { organizationId: org.id, planKey: "GROWTH" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { createLocation } = await import("@/app/(app)/locations/actions");
    const fd = new FormData();
    fd.set("name", "Downtown Store");
    const res = await createLocation(ctx.organizationId, fd);
    expect(res.error).toBeUndefined();
    expect(await prisma.location.count({ where: { organizationId: org.id, name: "Downtown Store" } })).toBe(1);
  });

  it("enforces the plan location cap", async () => {
    const org = await prisma.organization.create({ data: { name: "Cap", slug: `cap-${Date.now()}` } });
    await prisma.subscription.create({ data: { organizationId: org.id, planKey: "TRIAL" } }); // maxLocations 1
    await prisma.location.create({ data: { organizationId: org.id, name: "Only" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { createLocation } = await import("@/app/(app)/locations/actions");
    const fd = new FormData();
    fd.set("name", "Second");
    expect((await createLocation(ctx.organizationId, fd)).error).toMatch(/plan allows 1 location/);
  });

  it("rejects a parentId from another organization and creates nothing", async () => {
    const other = await prisma.organization.create({ data: { name: "Other", slug: `other-${Date.now()}` } });
    await prisma.subscription.create({ data: { organizationId: other.id, planKey: "GROWTH" } });
    const foreignParent = await prisma.location.create({
      data: { organizationId: other.id, name: "Foreign HQ" },
    });

    const org = await prisma.organization.create({ data: { name: "Mine", slug: `mine-${Date.now()}` } });
    await prisma.subscription.create({ data: { organizationId: org.id, planKey: "GROWTH" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { createLocation } = await import("@/app/(app)/locations/actions");
    const fd = new FormData();
    fd.set("name", "Child Store");
    fd.set("parentId", foreignParent.id);
    const res = await createLocation(ctx.organizationId, fd);

    expect(res.error).toBeTruthy();
    expect(await prisma.location.count({ where: { organizationId: org.id } })).toBe(0);
  });
});

/** A fresh organization on a plan with room, made the caller's active one. */
async function activeOrg() {
  const slug = `place-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const org = await prisma.organization.create({ data: { name: "Place", slug } });
  await prisma.subscription.create({ data: { organizationId: org.id, planKey: "GROWTH" } });
  ctx.organizationId = org.id;
  ctx.db = forOrg(org.id);
  ctx.actor = { kind: "user", userId: "u1", role: "MANAGER" };
  return org;
}

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) fd.set(key, value);
  return fd;
}

const find = (id: string) => prisma.location.findUniqueOrThrow({ where: { id } });

async function created(fields: Record<string, string>) {
  const { createLocation } = await import("@/app/(app)/locations/actions");
  expect(await createLocation(ctx.organizationId, form(fields))).toEqual({});
  return prisma.location.findFirstOrThrow({
    where: { organizationId: ctx.organizationId, name: fields.name },
  });
}

async function update(id: string, fields: Record<string, string>) {
  const { updateLocation } = await import("@/app/(app)/locations/actions");
  return updateLocation(ctx.organizationId, id, form(fields));
}

describe("a location's address", () => {
  it("is matched to coordinates when the location is created", async () => {
    await activeOrg();
    const row = await created({ name: "Store", city: "winter haven", region: "FL" });
    expect(row).toMatchObject({
      city: "winter haven",
      region: "FL",
      countryCode: "US",
      matchedPlace: "Winter Haven, FL",
    });
    expect(row.latitude).toBeCloseTo(28.0, 0);
    expect(row.longitude).toBeCloseTo(-81.7, 0);
  });

  it("stores no coordinates for a city that is not found", async () => {
    await activeOrg();
    const row = await created({ name: "Store", city: "Nowhereville", region: "FL" });
    expect(row).toMatchObject({ latitude: null, longitude: null, matchedPlace: null, countryCode: "US" });
  });

  it("has no state or country outside the US", async () => {
    await activeOrg();
    const row = await created({ name: "Store", city: "Winter Haven", region: "" });
    expect(row).toMatchObject({ region: null, countryCode: null, matchedPlace: null, latitude: null });
  });
});

describe("updateLocation", () => {
  const winterHaven = { name: "Store", city: "Winter Haven", region: "FL" };

  it("changes the city, matches it again and records the change", async () => {
    const org = await activeOrg();
    const row = await created(winterHaven);

    expect(await update(row.id, { name: "Shop", city: "Saint Petersburg", region: "FL" })).toEqual({});

    const after = await find(row.id);
    expect(after).toMatchObject({ name: "Shop", matchedPlace: "St. Petersburg, FL", countryCode: "US" });
    expect(after.latitude).toBeCloseTo(27.8, 1);
    expect(
      await prisma.auditLog.count({
        where: { organizationId: org.id, action: "location.update", targetId: row.id },
      }),
    ).toBe(1);
  });

  it("clears the match when the city is removed", async () => {
    await activeOrg();
    const row = await created(winterHaven);

    expect(await update(row.id, { name: "Store", city: "", region: "FL" })).toEqual({});

    expect(await find(row.id)).toMatchObject({
      city: null,
      latitude: null,
      longitude: null,
      matchedPlace: null,
    });
  });

  it("clears the match and the country when the location moves outside the US", async () => {
    await activeOrg();
    const row = await created(winterHaven);

    expect(await update(row.id, { name: "Store", city: "Winter Haven", region: "" })).toEqual({});

    expect(await find(row.id)).toMatchObject({
      region: null,
      countryCode: null,
      latitude: null,
      matchedPlace: null,
    });
  });

  it("keeps what the form does not ask for, and coordinates it never looked up", async () => {
    const org = await activeOrg();
    const row = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Imported",
        addressLine1: "1 Main St",
        temperatureUnit: "C",
        latitude: 51.5,
        longitude: -0.1,
      },
    });

    expect(await update(row.id, { name: "Renamed", city: "", region: "" })).toEqual({});

    expect(await find(row.id)).toMatchObject({
      name: "Renamed",
      addressLine1: "1 Main St",
      temperatureUnit: "C",
      latitude: 51.5,
      longitude: -0.1,
    });
  });

  it("sets and removes the parent", async () => {
    await activeOrg();
    const parent = await created({ name: "HQ" });
    const child = await created({ name: "Store" });

    expect(await update(child.id, { name: "Store", parentId: parent.id })).toEqual({});
    expect((await find(child.id)).parentId).toBe(parent.id);
    expect(await update(child.id, { name: "Store", parentId: "" })).toEqual({});
    expect((await find(child.id)).parentId).toBeNull();
  });

  it("refuses a parent that is itself or its own descendant", async () => {
    await activeOrg();
    const top = await created({ name: "Top" });
    const middle = await created({ name: "Middle", parentId: top.id });
    const bottom = await created({ name: "Bottom", parentId: middle.id });

    for (const parentId of [top.id, middle.id, bottom.id]) {
      expect((await update(top.id, { name: "Moved", parentId })).error).toMatch(/inside itself/);
    }
    expect(await find(top.id)).toMatchObject({ name: "Top", parentId: null });
  });

  it("refuses another organization's location and parent", async () => {
    await activeOrg();
    const foreign = await created({ name: "Foreign" });
    await activeOrg();
    const mine = await created({ name: "Mine" });

    expect((await update(foreign.id, { name: "Hijacked" })).error).toBeTruthy();
    expect((await update(mine.id, { name: "Mine", parentId: foreign.id })).error).toBeTruthy();
    expect((await find(foreign.id)).name).toBe("Foreign");
    expect((await find(mine.id)).parentId).toBeNull();
  });

  it("refuses a page drawn for another organization", async () => {
    await activeOrg();
    const row = await created({ name: "Store" });
    const { updateLocation } = await import("@/app/(app)/locations/actions");

    expect((await updateLocation("other", row.id, form({ name: "Changed" }))).error).toBeTruthy();
    expect((await find(row.id)).name).toBe("Store");
  });

  it("refuses a role without location.update", async () => {
    await activeOrg();
    const row = await created({ name: "Store" });
    ctx.actor = { kind: "user", userId: "u1", role: "CONTENT_MANAGER" };

    await expect(update(row.id, { name: "Changed" })).rejects.toThrow(/permission/i);
    expect((await find(row.id)).name).toBe("Store");
  });
});

describe("the Locations page", () => {
  type TableProps = { rows: Array<{ name: string; weather: string }>; canEdit: boolean };

  async function table() {
    const { default: LocationsPage } = await import("@/app/(app)/locations/page");
    const page = (await LocationsPage()) as ReactElement<{ children: ReactElement<TableProps>[] }>;
    return page.props.children[1].props;
  }

  it("says where each location's weather is for, and who may edit", async () => {
    await activeOrg();
    await created({ name: "A", city: "Winter Haven", region: "FL" });
    await created({ name: "B" });

    expect(await table()).toMatchObject({
      canEdit: true,
      rows: [
        { name: "A", weather: "Winter Haven, FL" },
        { name: "B", weather: "No weather: add a city and state" },
      ],
    });
    ctx.actor = { kind: "user", userId: "u1", role: "VIEWER" };
    expect((await table()).canEdit).toBe(false);
  });

  it("says that a city and state were not found, or what is still missing", async () => {
    await activeOrg();
    await created({ name: "A", city: "Nowhereville", region: "FL" });
    await created({ name: "B", city: "Winter Haven" });
    await created({ name: "C", region: "FL" });

    expect((await table()).rows.map((row) => row.weather)).toEqual([
      "No weather: Nowhereville, FL was not found. Try a nearby city",
      "No weather: add a city and state",
      "No weather: add a city and state",
    ]);
  });

  // Saved before matching, or by an import: the first screen to ask finds it.
  it("does not call a place not found before it was looked up", async () => {
    const org = await activeOrg();
    const data = { organizationId: org.id, city: "Ft Myers", region: "fl" };
    await prisma.location.create({ data: { ...data, name: "A" } });
    await prisma.location.create({ data: { ...data, name: "B", countryCode: "CA" } });

    expect((await table()).rows.map((row) => row.weather)).toEqual([
      "Fort Myers, FL",
      "No weather: Ft Myers, fl was not found. Try a nearby city",
    ]);
  });
});
