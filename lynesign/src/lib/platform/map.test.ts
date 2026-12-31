import type { PlatformRole } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { listMapLocations } from "@/lib/platform/map";
import { makeOrg } from "@/test/helpers/orgs";

let platformRole: PlatformRole | null = "SUPPORT";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "admin-1", email: "admin@x.test", platformRole } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const NOW = new Date("2026-12-31T12:00:00Z");

describe("listMapLocations", () => {
  it("lists every customer's locations, counting the screens that have a player", async () => {
    platformRole = "SUPPORT";
    const { org } = await makeOrg();
    const location = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Wash and Fold",
        addressLine1: "5716 Fondren Rd",
        city: "Houston",
        region: "TX",
        postalCode: "77036",
        latitude: 29.7,
        longitude: -95.5,
      },
    });
    const screen = (name: string, secondsAgo: number | null, paired = true) =>
      prisma.screen.create({
        data: {
          organizationId: org.id,
          locationId: location.id,
          name,
          status: paired ? "ONLINE" : "UNPAIRED",
          deviceTokenHash: paired ? `${location.id}-${name}` : null,
          lastSeenAt: secondsAgo === null ? null : new Date(NOW.getTime() - secondsAgo * 1000),
        },
      });
    await screen("A front", 10);
    await screen("B back", 4000);
    await screen("C spare", null, false);
    const bare = await prisma.location.create({ data: { organizationId: org.id, name: "Nowhere" } });

    const listed = await listMapLocations(NOW);

    expect(listed.find((l) => l.id === location.id)).toMatchObject({
      name: "Wash and Fold",
      customer: org.name,
      address: "5716 Fondren Rd, Houston, TX 77036",
      latitude: 29.7,
      longitude: -95.5,
      timeZone: "UTC",
      hours: "All day",
      screens: 3,
      online: 1,
      offline: 1,
      unpaired: 1,
      players: [
        { name: "A front", online: true, lastSeen: "less than a minute ago" },
        { name: "B back", online: false, lastSeen: "about 1 hour ago" },
      ],
    });
    expect(listed.find((l) => l.id === bare.id)).toMatchObject({
      address: "No address",
      latitude: null,
      screens: 0,
      online: 0,
      offline: 0,
      players: [],
    });
  });

  it("is for the team only", async () => {
    platformRole = null;
    await expect(listMapLocations(NOW)).rejects.toThrow();
  });
});

describe("what was removed", () => {
  it("is neither listed nor counted", async () => {
    platformRole = "SUPPORT";
    const { org } = await makeOrg();
    const archivedAt = new Date();
    const open = await prisma.location.create({ data: { organizationId: org.id, name: "Open" } });
    const shut = await prisma.location.create({
      data: { organizationId: org.id, name: "Shut", archivedAt },
    });
    await prisma.screen.create({
      data: { organizationId: org.id, locationId: open.id, name: "Gone", archivedAt },
    });

    const listed = await listMapLocations(NOW);

    expect(listed.find((l) => l.id === open.id)).toMatchObject({ screens: 0 });
    expect(listed.find((l) => l.id === shut.id)).toBeUndefined();
  });
});
