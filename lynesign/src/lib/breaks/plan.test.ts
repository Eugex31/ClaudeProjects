import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

import { breakPlanFor } from "@/lib/breaks/plan";
import { prisma } from "@/lib/db/root";
import { logger } from "@/lib/logging";
import { storage } from "@/lib/storage";
import { clearBreaks, seedForecast, sponsor, winterHaven } from "@/test/helpers/breaks";
import { makeOrg } from "@/test/helpers/orgs";

/** 9 PM on 28 December in New York, already the 29th in UTC. */
const NOW = new Date("2026-12-29T02:00:00Z");
const day = (date: string) => new Date(`${date}T00:00:00Z`);

async function screenAt(location: Partial<Prisma.LocationUncheckedCreateInput> = {}) {
  const { org } = await makeOrg();
  const { id: locationId } = await winterHaven(org.id, location);
  return prisma.screen.create({ data: { organizationId: org.id, locationId, name: "Lobby" } });
}

const names = async (screen: Awaited<ReturnType<typeof screenAt>>) =>
  (await breakPlanFor(screen, NOW))?.sponsors.map((s) => s.name);

beforeEach(async () => {
  await clearBreaks();
  await seedForecast(NOW);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("no network in tests"))),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await clearBreaks();
});

describe("breakPlanFor", () => {
  it("carries the settings, the weather card and the sponsors", async () => {
    const acme = await sponsor();

    const plan = await breakPlanFor(await screenAt(), NOW);

    expect(plan).toMatchObject({
      everySeconds: 180,
      seconds: 15,
      card: { place: "Winter Haven", unit: "F", fetchedAt: NOW.toISOString() },
      sponsors: [
        { id: acme.id, name: "Acme Coffee", video: false, logo: { mediaId: acme.logoId } },
      ],
    });
    const url = new URL(plan!.sponsors[0].logo.url);
    expect(url.pathname.endsWith(acme.logoKey)).toBe(true);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  });

  it("says which sponsors have a video", async () => {
    await sponsor({ logoId: "videologo", logoKey: "platform/sponsors/videologo.mp4" });

    expect((await breakPlanFor(await screenAt(), NOW))!.sponsors[0].video).toBe(true);
  });

  it("follows the platform's settings", async () => {
    await prisma.breakSettings.create({ data: { id: "platform", everyMinutes: 5, seconds: 20 } });

    expect(await breakPlanFor(await screenAt(), NOW)).toMatchObject({
      everySeconds: 300,
      seconds: 20,
      sponsors: [],
    });
  });

  it("judges a sponsor's dates on the date in the forecast's time zone", async () => {
    await sponsor({ name: "Ends today", endsOn: day("2026-12-28") });
    await sponsor({ name: "Starts tomorrow", startsOn: day("2026-12-29") });

    expect(await names(await screenAt({ timeZone: "UTC" }))).toEqual(["Ends today"]);
  });

  it("gives a screen the sponsors of its state", async () => {
    await sponsor({ name: "Florida", states: ["FL"] });
    await sponsor({ name: "Georgia", states: ["GA"] });
    await sponsor({ name: "Everywhere" });

    const found = await names(await screenAt({ region: " fl " }));

    expect(found?.sort()).toEqual(["Everywhere", "Florida"]);
  });

  it("gives a region that is no state code only the sponsors shown everywhere", async () => {
    await sponsor({ name: "Florida", states: ["FL"] });
    await sponsor({ name: "Everywhere" });

    expect(await names(await screenAt({ region: "Florida" }))).toEqual(["Everywhere"]);
  });

  it("is null for a screen with breaks switched off", async () => {
    const screen = await screenAt();

    expect(await breakPlanFor({ ...screen, breaksEnabled: false }, NOW)).toBeNull();
  });

  it("is null while the weather is stopped for every screen", async () => {
    await prisma.breakSettings.create({ data: { id: "platform", weather: false } });

    expect(await breakPlanFor(await screenAt(), NOW)).toBeNull();
  });

  it("is null when the location gets no weather", async () => {
    const screen = await screenAt({
      city: null,
      latitude: null,
      longitude: null,
      matchedPlace: null,
    });

    expect(await breakPlanFor(screen, NOW)).toBeNull();
  });

  it("is null for a screen with no location in its organization", async () => {
    const screen = await screenAt();
    const elsewhere = await screenAt();

    expect(await breakPlanFor({ ...screen, locationId: elsewhere.locationId }, NOW)).toBeNull();
  });

  it("logs an error and returns null instead of throwing", async () => {
    await sponsor();
    const screen = await screenAt();
    const failure = new Error("storage is down");
    vi.spyOn(storage, "createDownloadUrl").mockRejectedValue(failure);
    const logged = vi.spyOn(logger, "error").mockImplementation(() => {});

    expect(await breakPlanFor(screen, NOW)).toBeNull();
    expect(logged).toHaveBeenCalledWith({ err: failure, screenId: screen.id }, "breaks failed");
  });
});
