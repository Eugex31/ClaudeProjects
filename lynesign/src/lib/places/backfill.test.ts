import { describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { backfillLocations } from "./backfill";
import { lookupPlace } from "./index";

const geocode = vi.hoisted(() => vi.fn());
vi.mock("./census-geocoder", () => ({ geocodeStreet: geocode }));

describe("backfillLocations", () => {
  it("sets the time zone and position from a saved ZIP code, and names what it left", async () => {
    geocode.mockResolvedValue(null);
    const org = await prisma.organization.create({ data: { name: "Old", slug: `old-${Date.now()}` } });
    const add = (name: string, data: object) =>
      prisma.location.create({ data: { organizationId: org.id, name, ...data } });
    const old = await add("Old", {
      city: "Houston",
      region: "TX",
      postalCode: "77036",
      timeZone: "America/New_York",
      // Where the old form put it: the middle of the city.
      latitude: lookupPlace("Houston", "TX")!.latitude,
      longitude: lookupPlace("Houston", "TX")!.longitude,
      matchedPlace: "Houston, TX",
    });
    const noZip = await add("No ZIP", { city: "Houston", region: "TX" });
    const blank = await add("Blank", {});
    const street = await add("Street", {
      addressLine1: "5716 Fondren Rd",
      city: "Houston",
      region: "TX",
      postalCode: "77036",
    });
    const abroad = await add("Abroad", { postalCode: "M5V 2T6", region: "ON", countryCode: "CA" });

    geocode.mockImplementation(async (address: { street: string }) =>
      address.street === "5716 Fondren Rd" ? { latitude: 29.7186, longitude: -95.5205 } : null,
    );
    const result = await backfillLocations();
    // Run again while the Census does not answer: what was found stays.
    geocode.mockResolvedValue(null);
    await backfillLocations();

    expect(result.updated).toContain("Old");
    expect(result.left).toContain("No ZIP");
    const find = (id: string) => prisma.location.findUniqueOrThrow({ where: { id } });
    expect(await find(old.id)).toMatchObject({ timeZone: "America/Chicago", countryCode: "US" });
    expect((await find(old.id)).longitude).toBeCloseTo(-95.54, 1);
    expect(await find(noZip.id)).toMatchObject({ timeZone: "UTC", latitude: null });
    expect(result.left).toContain(blank.name);
    expect(await find(street.id)).toMatchObject({ latitude: 29.7186, longitude: -95.5205 });
    expect(await find(abroad.id)).toMatchObject({ timeZone: "UTC", region: "ON" });
  });
});
