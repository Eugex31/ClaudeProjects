import { beforeEach, describe, it, expect, vi } from "vitest";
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
const geocode = vi.hoisted(() => vi.fn());
vi.mock("@/lib/places/census-geocoder", () => ({ geocodeStreet: geocode }));
beforeEach(() => {
  geocode.mockReset().mockResolvedValue(null);
});

describe("createLocation", () => {
  it("creates a location scoped to the active org", async () => {
    const org = await prisma.organization.create({ data: { name: "Loc", slug: `loc-${Date.now()}` } });
    await prisma.subscription.create({ data: { organizationId: org.id, planKey: "GROWTH" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { createLocation } = await import("@/app/(app)/locations/actions");
    const fd = new FormData();
    fd.set("name", "Downtown Store");
    fd.set("region", "outside");
    fd.set("timeZone", "Europe/London");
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

/** A submitted form. One that says nothing about the state is outside the US. */
function form(fields: Record<string, string>) {
  const fd = new FormData();
  const outside = fields.region === undefined ? { region: "outside", timeZone: "Europe/London" } : {};
  for (const [key, value] of Object.entries({ ...outside, ...fields })) fd.set(key, value);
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

const winterHaven = { name: "Store", city: "Winter Haven", region: "FL", postalCode: "33880" };
const houston = { name: "Store", city: "houston", region: "TX", postalCode: "77036" };
const street = { ...houston, addressLine1: "5716 Fondren Rd" };

describe("a location's address", () => {
  it("takes the time zone and position from the ZIP code, whatever was chosen", async () => {
    await activeOrg();
    const row = await created({ ...houston, timeZone: "America/New_York" });
    expect(row).toMatchObject({
      city: "houston",
      region: "TX",
      countryCode: "US",
      postalCode: "77036",
      timeZone: "America/Chicago",
      matchedPlace: "Houston, TX",
    });
    expect(row.latitude).toBeCloseTo(29.7, 1);
    expect(row.longitude).toBeCloseTo(-95.54, 1);
    expect(geocode).not.toHaveBeenCalled();
  });

  it("is placed at its street address when the Census knows it", async () => {
    await activeOrg();
    geocode.mockResolvedValue({ latitude: 29.7185861, longitude: -95.5204563 });
    const row = await created({ ...street, postalCode: "77036-1234" });
    expect(row).toMatchObject({
      addressLine1: "5716 Fondren Rd",
      postalCode: "77036-1234",
      latitude: 29.7185861,
      longitude: -95.5204563,
    });
    expect(geocode).toHaveBeenCalledWith({
      street: "5716 Fondren Rd",
      city: "houston",
      state: "TX",
      zip: "77036",
    });
  });

  it("is placed at the centre of the ZIP area when the street is not found", async () => {
    await activeOrg();
    const row = await created(street);
    expect(row.latitude).toBeCloseTo(29.7, 1);
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ postalCode: "" }, "Enter the ZIP code."],
    [{ postalCode: "7703" }, "Enter a 5 digit ZIP code."],
    [{ city: "" }, "Enter the city."],
    [{ region: "" }, "Choose a state, or Outside the US."],
    [{ region: "ZZ" }, "Choose a state, or Outside the US."],
  ])("refuses %j", async (wrong, error) => {
    await activeOrg();
    const { createLocation } = await import("@/app/(app)/locations/actions");
    expect(await createLocation(ctx.organizationId, form({ ...houston, ...wrong }))).toEqual({ error });
    expect(await prisma.location.count({ where: { organizationId: ctx.organizationId } })).toBe(0);
  });

  it("asks for a time zone when the list does not have the ZIP code", async () => {
    await activeOrg();
    const unlisted = { ...houston, postalCode: "00000" };
    const { createLocation } = await import("@/app/(app)/locations/actions");
    expect(await createLocation(ctx.organizationId, form(unlisted))).toEqual({
      error: "Choose a time zone.",
    });

    const row = await created({ ...unlisted, timeZone: "America/Chicago" });
    expect(row).toMatchObject({ timeZone: "America/Chicago", matchedPlace: "Houston, TX" });
    expect(row.latitude).toBeCloseTo(29.8, 0);
  });

  it("asks for a time zone outside the US, and gives it no state or position", async () => {
    await activeOrg();
    const abroad = { name: "Store", city: "London", region: "outside" };
    const { createLocation } = await import("@/app/(app)/locations/actions");
    for (const timeZone of ["", "UTC"]) {
      expect(await createLocation(ctx.organizationId, form({ ...abroad, timeZone }))).toEqual({
        error: "Choose a time zone.",
      });
    }

    const row = await created({ ...abroad, timeZone: "Europe/London" });
    expect(row).toMatchObject({
      timeZone: "Europe/London",
      region: null,
      countryCode: null,
      matchedPlace: null,
      latitude: null,
    });
  });
});

describe("updateLocation", () => {
  it("moves with its ZIP code and records the change", async () => {
    const org = await activeOrg();
    const row = await created(winterHaven);

    const moved = { ...winterHaven, name: "Shop", city: "Saint Petersburg", postalCode: "33701" };
    expect(await update(row.id, moved)).toEqual({});

    const after = await find(row.id);
    expect(after).toMatchObject({ name: "Shop", matchedPlace: "St. Petersburg, FL", postalCode: "33701" });
    expect(after.latitude).toBeCloseTo(27.8, 1);
    expect(
      await prisma.auditLog.count({
        where: { organizationId: org.id, action: "location.update", targetId: row.id },
      }),
    ).toBe(1);
  });

  it("looks the street up again only when the address changes", async () => {
    await activeOrg();
    geocode.mockResolvedValue({ latitude: 29.7185861, longitude: -95.5204563 });
    const row = await created(street);
    geocode.mockClear();

    expect(await update(row.id, { ...street, name: "Renamed" })).toEqual({});
    expect(geocode).not.toHaveBeenCalled();
    expect((await find(row.id)).latitude).toBe(29.7185861);

    expect(await update(row.id, { ...street, addressLine1: "1 Main St" })).toEqual({});
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it("refuses a time zone that does not exist", async () => {
    await activeOrg();
    const row = await created({ name: "Store" });

    expect(await update(row.id, { name: "Store", region: "outside", timeZone: "America/Houston" })).toEqual({
      error: "Enter a real time zone, such as America/Chicago.",
    });
    expect((await find(row.id)).timeZone).toBe("Europe/London");
  });

  it("loses its position and country when it moves outside the US", async () => {
    await activeOrg();
    const row = await created(winterHaven);

    const abroad = { ...winterHaven, region: "outside", timeZone: "Europe/London" };
    expect(await update(row.id, abroad)).toEqual({});

    expect(await find(row.id)).toMatchObject({
      region: null,
      countryCode: null,
      latitude: null,
      matchedPlace: null,
      timeZone: "Europe/London",
    });
  });

  it("keeps what the form does not ask for, and coordinates it never looked up", async () => {
    const org = await activeOrg();
    const row = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Imported",
        addressLine1: "1 Main St",
        region: "ON",
        countryCode: "CA",
        temperatureUnit: "C",
        latitude: 51.5,
        longitude: -0.1,
      },
    });

    const renamed = {
      name: "Renamed",
      addressLine1: "1 Main St",
      region: "outside",
      timeZone: "America/Toronto",
    };
    expect(await update(row.id, renamed)).toEqual({});

    expect(await find(row.id)).toMatchObject({
      name: "Renamed",
      region: "ON",
      countryCode: "CA",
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
    await created({ ...winterHaven, name: "A" });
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

  // Rows from before ZIP codes were asked for, or from an import.
  it("says that a city and state were not found, or what is still missing", async () => {
    const org = await activeOrg();
    const organizationId = org.id;
    await prisma.location.create({ data: { organizationId, name: "A", city: "Nowhereville", region: "FL" } });
    await prisma.location.create({ data: { organizationId, name: "B", city: "Winter Haven" } });
    await prisma.location.create({ data: { organizationId, name: "C", region: "FL" } });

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

describe("a location's working hours", () => {
  const week = [null, [600, 1080], [600, 1320], null, null, null, null];

  async function savedHours(hours?: string) {
    const org = await prisma.organization.create({
      data: { name: "Hours", slug: `hours-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    });
    const row = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Shop",
        region: "outside",
        timeZone: "Europe/London",
        hours: week,
      },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { updateLocation } = await import("@/app/(app)/locations/actions");
    const fd = new FormData();
    fd.set("name", "Shop");
    fd.set("region", "outside");
    fd.set("timeZone", "Europe/London");
    if (hours !== undefined) fd.set("hours", hours);
    const result = await updateLocation(org.id, row.id, fd);
    const after = await prisma.location.findUniqueOrThrow({ where: { id: row.id } });
    return { result, hours: after.hours };
  }

  it("are saved as the form sends them", async () => {
    const next = [[0, 0], null, null, null, null, null, null];
    expect((await savedHours(JSON.stringify(next))).hours).toEqual(next);
  });

  it("are removed when the form sends none", async () => {
    expect((await savedHours("")).hours).toBeNull();
  });

  it("stay as they are when the form does not ask", async () => {
    expect((await savedHours()).hours).toEqual(week);
  });

  it.each(["{", "[1,2]", JSON.stringify([[0, 5000], null, null, null, null, null, null])])(
    "refuses %s and keeps what there was",
    async (sent) => {
      const after = await savedHours(sent);
      expect(after.result.error).toBe("Check the working hours.");
      expect(after.hours).toEqual(week);
    },
  );
});
