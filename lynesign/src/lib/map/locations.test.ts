import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { listOrgMapLocations } from "@/lib/map/locations";
import { makeOrg } from "@/test/helpers/orgs";

const NOW = new Date("2026-12-31T12:00:00Z");

async function orgWithShop(name: string) {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name, latitude: 29.7, longitude: -95.5 },
  });
  await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      name: "Front",
      status: "ONLINE",
      deviceTokenHash: `${location.id}-front`,
      lastSeenAt: NOW,
    },
  });
  return { org, location };
}

describe("listOrgMapLocations", () => {
  it("lists only the organization's own locations", async () => {
    const mine = await orgWithShop("Mine");
    await orgWithShop("Theirs");

    const listed = await listOrgMapLocations(forOrg(mine.org.id), NOW);

    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: mine.location.id, online: 1, offline: 0 });
    expect(listed[0].customer).toBeUndefined();
  });
});
