/** Which network campaigns a screen is sent. Signing a link asks nothing of storage. */

import { beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db/root";
import { networkPlanFor } from "@/lib/network/plan";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { networkCampaign } from "@/test/helpers/network";
import { makeOrg } from "@/test/helpers/orgs";

const day = (date: string) => new Date(`${date}T00:00:00Z`);
// 8 PM on 2 November in Chicago.
const NOW = new Date("2026-11-03T02:00:00Z");

beforeEach(async () => {
  await resetDb();
  await seedPlans();
});

async function screenIn(region: string | null, timeZone = "America/Chicago") {
  const { org } = await makeOrg();
  const organizationId = org.id;
  const location = await prisma.location.create({
    data: { organizationId, name: "Shop", region, timeZone },
  });
  return prisma.screen.create({
    data: { organizationId, locationId: location.id, name: "Lobby", breaksEnabled: false },
  });
}

const names = async (screen: Awaited<ReturnType<typeof screenIn>>, now = NOW) =>
  (await networkPlanFor(screen, now))?.ads.map((ad) => ad.id) ?? [];

describe("networkPlanFor", () => {
  it("sends a screen the ad with how often breaks happen, whatever its weather switch", async () => {
    const vote = await networkCampaign({ endsOn: day("2026-11-03"), everyMinutes: 25 });
    const screen = await screenIn("TX");

    expect(await networkPlanFor(screen, NOW)).toEqual({
      timeZone: "America/Chicago",
      everySeconds: 180,
      seconds: 15,
      ads: [
        {
          id: vote.id,
          kind: "IMAGE",
          lastDay: "2026-11-03",
          everySeconds: 1500,
          media: { mediaId: vote.mediaId, url: expect.stringContaining(vote.mediaId) },
        },
      ],
    });
  });

  it("is null for a screen with campaigns switched off", async () => {
    await networkCampaign({ endsOn: day("2026-11-03") });
    const screen = await screenIn("TX");

    expect(await networkPlanFor({ ...screen, networkEnabled: false }, NOW)).toBeNull();
  });

  it("is null when there is nothing to show", async () => {
    await networkCampaign({ enabled: false });
    expect(await networkPlanFor(await screenIn("TX"), NOW)).toBeNull();
  });

  it("leaves out a deleted campaign", async () => {
    await networkCampaign({ archivedAt: new Date() });
    expect(await networkPlanFor(await screenIn("TX"), NOW)).toBeNull();
  });

  it("goes by the customers chosen", async () => {
    const screen = await screenIn("TX");
    const other = await screenIn("TX");
    const mine = await networkCampaign({
      allCustomers: false,
      organizationIds: [screen.organizationId],
    });

    expect(await names(screen)).toEqual([mine.id]);
    expect(await names(other)).toEqual([]);
  });

  it("goes by the states chosen, however the region is typed", async () => {
    const texas = await networkCampaign({ states: ["TX"] });

    expect(await names(await screenIn(" tx "))).toEqual([texas.id]);
    expect(await names(await screenIn("FL"))).toEqual([]);
    expect(await names(await screenIn(null))).toEqual([]);
  });

  it("takes no region of another country for a state", async () => {
    await networkCampaign({ states: ["WA"] });
    const everywhere = await networkCampaign();
    const perth = await screenIn("WA");
    await prisma.location.update({
      where: { id: perth.locationId },
      data: { countryCode: "AU" },
    });

    expect(await names(perth)).toEqual([everywhere.id]);
  });

  it("counts the first and last day where the screen is", async () => {
    // 2 November in Chicago, already 3 November in London.
    const last = await networkCampaign({ endsOn: day("2026-11-02") });
    const chicago = await screenIn("TX");
    const london = await screenIn(null, "Europe/London");

    expect(await names(chicago)).toEqual([last.id]);
    expect(await names(london)).toEqual([]);

    await prisma.networkCampaign.update({
      where: { id: last.id },
      data: { startsOn: day("2026-11-03"), endsOn: day("2026-11-05") },
    });
    expect(await names(chicago)).toEqual([]);
    expect(await names(london)).toEqual([last.id]);
  });

  it("reads a zone that is not one as UTC", async () => {
    const vote = await networkCampaign({ startsOn: day("2026-11-03") });

    expect(await names(await screenIn("TX", "Houston"))).toEqual([vote.id]);
  });
});
