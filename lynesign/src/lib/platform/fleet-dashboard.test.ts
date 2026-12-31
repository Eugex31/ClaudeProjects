import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { fleetDashboard } from "@/lib/platform/fleet-dashboard";
import { resetDb, seedPlans } from "@/test/helpers/db";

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

const NOW = new Date("2026-12-31T18:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const DAY = 24 * 60;
const CLOSED = [null, null, null, null, null, null, null];

let made = 0;
async function pi(
  minutesSilent: number | null,
  { onScreen = true, hours = undefined as unknown, retired = false } = {},
) {
  made += 1;
  let screenId: string | null = null;
  if (onScreen) {
    const org = await prisma.organization.create({ data: { name: "Acme", slug: `dash-${made}` } });
    const location = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Lobby",
        timeZone: "America/Chicago",
        hours: hours as never,
      },
    });
    const screen = await prisma.screen.create({
      data: { organizationId: org.id, locationId: location.id, name: "Front" },
    });
    screenId = screen.id;
  }
  return prisma.device.create({
    data: {
      serial: `serial-${made}`,
      tag: `LS-${made}`,
      screenId,
      lastSeenAt: minutesSilent === null ? null : ago(minutesSilent),
      retiredAt: retired ? NOW : null,
    },
  });
}

const outage = async (deviceId: string, started: number, ended: number | null) =>
  prisma.deviceOutage.create({
    data: {
      deviceId,
      screenId: (await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).screenId ?? "",
      customer: "Acme",
      location: "Lobby",
      screen: "Front",
      startedAt: ago(started),
      endedAt: ended === null ? null : ago(ended),
    },
  });

beforeEach(async () => {
  await resetDb();
  await seedPlans();
  platformRole = "SUPPORT";
  made = 0;
});

describe("fleetDashboard", () => {
  it("is for the LyneSign team only", async () => {
    platformRole = null;
    await expect(fleetDashboard(NOW)).rejects.toThrow();
  });

  it("counts the Pis online, down and in stock", async () => {
    await pi(1);
    await pi(1, { onScreen: false });
    await pi(null, { onScreen: false });
    await pi(30);
    await pi(30, { retired: true });

    const { online, down, inStock } = await fleetDashboard(NOW);

    expect({ online, down, inStock }).toEqual({ online: 2, down: 1, inStock: 2 });
  });

  // Every Pi in the fleet is in one of the counts.
  it("counts as offline a Pi on a screen that is silent and not down", async () => {
    await pi(5);
    await pi(90, { hours: CLOSED });
    await pi(null);
    await pi(30);
    await pi(1);
    await pi(30, { onScreen: false });

    const { online, offline, down, inStock } = await fleetDashboard(NOW);

    expect({ online, offline, down, inStock }).toEqual({
      online: 1,
      offline: 3,
      down: 1,
      inStock: 1,
    });
  });

  it("lists what is down now, longest first, with no worker running", async () => {
    const short = await pi(15);
    const long = await pi(90);
    await pi(5);
    await pi(90, { hours: CLOSED });

    const { downNow } = await fleetDashboard(NOW);

    expect(downNow).toEqual([
      {
        deviceId: long.id,
        name: "LS-2",
        customer: "Acme",
        location: "Lobby",
        screen: "Front",
        since: ago(90),
      },
      expect.objectContaining({ deviceId: short.id, since: ago(15) }),
    ]);
  });

  // It went down while open, and closing time does not bring it back.
  it("keeps an unfinished outage down outside the hours", async () => {
    const closed = await pi(90, { hours: CLOSED });
    await outage(closed.id, 90, null);

    const { down, downNow } = await fleetDashboard(NOW);

    expect(down).toBe(1);
    expect(downNow[0]).toMatchObject({ deviceId: closed.id, since: ago(90) });
  });

  it("does not list a Pi that is back before the worker has seen it", async () => {
    const back = await pi(0);
    await outage(back.id, 90, null);

    expect((await fleetDashboard(NOW)).downNow).toEqual([]);
  });

  it("lists the outages of the last 7 days, newest first", async () => {
    const one = await pi(1);
    await outage(one.id, 9 * DAY, 8 * DAY);
    const recent = await outage(one.id, 120, 60);
    // Began long ago and ended within the week.
    const long = await outage(one.id, 30 * DAY, 2 * DAY);

    const { outages } = await fleetDashboard(NOW);

    expect(outages.map((o) => o.id)).toEqual([recent.id, long.id]);
    expect(outages[0]).toMatchObject({
      deviceId: one.id,
      name: "LS-1",
      customer: "Acme",
      startedAt: ago(120),
      endedAt: ago(60),
    });
  });
});
