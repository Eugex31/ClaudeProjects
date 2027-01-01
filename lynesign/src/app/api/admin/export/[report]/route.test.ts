import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/admin/export/[report]/route";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { networkCampaign } from "@/test/helpers/network";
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

const get = (report: string, query = "") =>
  GET(new Request(`http://x/api/admin/export/${report}${query}`), {
    params: Promise.resolve({ report }),
  });

/** The CSV's lines, without the header. */
const rows = async (response: Response) => (await response.text()).trim().split("\r\n").slice(1);

async function place(timeZone = "America/Chicago") {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby", timeZone },
  });
  const screen = await prisma.screen.create({
    data: { organizationId: org.id, locationId: location.id, name: "Front", asleep: false },
  });
  return { org, location, screen };
}

beforeEach(async () => {
  await resetDb();
  await seedPlans();
  await prisma.device.deleteMany();
  await prisma.sponsor.deleteMany();
  platformRole = "SUPPORT";
});

describe("the Pis export", () => {
  it("lists every Pi with where it is and how it is", async () => {
    const { org, screen } = await place();
    await prisma.device.create({
      data: {
        serial: "s-1",
        tag: "LS-001",
        screenId: screen.id,
        lastSeenAt: new Date(),
        report: { playerVersion: "20261231.0220" },
      },
    });
    await prisma.device.create({ data: { serial: "s-2", tag: "LS-002" } });
    await prisma.device.create({ data: { serial: "s-3", tag: "LS-003", retiredAt: new Date() } });

    const response = await get("devices");

    expect(response.headers.get("content-disposition")).toMatch(/lynesign-pis-\d{4}-\d\d-\d\d\.csv/);
    const [first, second, third] = await rows(response);
    expect(first).toMatch(
      new RegExp(`^LS-001,Online,${org.name},Lobby,Front,\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d,America/Chicago,20261231\\.0220$`),
    );
    expect(second).toBe("LS-002,In stock,,,,,UTC,");
    expect(third).toBe("LS-003,Retired,,,,,UTC,");
  });

  it("calls a Pi silent past its hours Down", async () => {
    const { screen } = await place();
    await prisma.device.create({
      data: {
        serial: "s-1",
        tag: "LS-001",
        screenId: screen.id,
        lastSeenAt: new Date(Date.now() - 60 * 60_000),
      },
    });

    expect((await rows(await get("devices")))[0]).toContain("LS-001,Down,");
  });
});

describe("a customized Pis export", () => {
  async function fleet() {
    const acme = await place();
    const bolt = await place();
    const pi = (serial: string, tag: string, screenId?: string, lastSeenAt?: Date) =>
      prisma.device.create({ data: { serial, tag, screenId, lastSeenAt } });
    await pi("s-1", "LS-001", acme.screen.id, new Date());
    await pi("s-2", "LS-002", bolt.screen.id, new Date());
    await pi("s-3", "LS-003");
    return { acme, bolt };
  }

  it("holds only the organization, status and columns asked for", async () => {
    const { acme } = await fleet();

    const text = await (
      await get(
        "devices",
        `?organization=${acme.org.id}&status=Online&column=Status&column=Pi+ID&column=Nonsense`,
      )
    ).text();

    // The columns keep the report's order, not the order asked in.
    expect(text).toBe("Pi ID,Status\r\nLS-001,Online\r\n");
  });

  it("filters by status alone, and keeps every column when none is named", async () => {
    await fleet();

    expect(await rows(await get("devices", "?status=In+stock&organization="))).toEqual([
      "LS-003,In stock,,,,,UTC,",
    ]);
  });
});

describe("a customized outages export", () => {
  it("holds only the organization, Pi and columns asked for", async () => {
    const acme = await place();
    const bolt = await place();
    const pis = [];
    for (const [i, { screen }] of [acme, bolt, acme].entries()) {
      const device = await prisma.device.create({ data: { serial: `o-${i}`, tag: `LS-00${i}` } });
      await prisma.deviceOutage.create({
        data: {
          deviceId: device.id,
          screenId: screen.id,
          customer: "Then",
          location: "Lobby",
          screen: "Front",
          startedAt: new Date(`2026-09-02T1${i}:00:00Z`),
        },
      });
      pis.push(device.id);
    }
    const query = "?from=2026-09-02&to=2026-09-02&column=Pi+ID";

    expect(await rows(await get("outages", `${query}&organization=${acme.org.id}`))).toEqual([
      "LS-000",
      "LS-002",
    ]);
    expect(await rows(await get("outages", `${query}&pi=${pis[2]}`))).toEqual(["LS-002"]);
    expect(await rows(await get("outages", query))).toEqual(["LS-000", "LS-001", "LS-002"]);
  });
});

describe("the outages export", () => {
  async function outage(screenId: string, startedAt: string, endedAt: string | null) {
    const device = await prisma.device.create({
      data: { serial: `o-${startedAt}`, tag: "LS-001" },
    });
    await prisma.deviceOutage.create({
      data: {
        deviceId: device.id,
        screenId,
        customer: "Acme",
        location: "Lobby",
        screen: "Front",
        startedAt: new Date(startedAt),
        endedAt: endedAt ? new Date(endedAt) : null,
      },
    });
  }

  it("lists those that began in the dates, in the location's own time", async () => {
    const { screen } = await place();
    await outage(screen.id, "2026-09-03T02:00:00Z", "2026-09-03T02:45:00Z");
    await outage(screen.id, "2026-09-03T18:00:00Z", null);
    await outage(screen.id, "2026-08-01T18:00:00Z", null);

    const response = await get("outages", "?from=2026-09-02&to=2026-09-02");

    expect(response.headers.get("content-disposition")).toContain(
      "lynesign-outages-2026-09-02-to-2026-09-02.csv",
    );
    expect(await rows(response)).toEqual([
      "LS-001,Acme,Lobby,Front,2026-09-02 21:00,2026-09-02 21:45,America/Chicago,45",
    ]);
    expect(await rows(await get("outages", "?from=2026-09-03&to=2026-09-03"))).toEqual([
      "LS-001,Acme,Lobby,Front,2026-09-03 13:00,,America/Chicago,",
    ]);
  });
});

describe("the sponsor plays export", () => {
  it("adds up each sponsor's plays by day and screen, for a Manager", async () => {
    platformRole = "MANAGER";
    const { org, screen } = await place();
    const sponsor = await prisma.sponsor.create({
      data: {
        name: "Joe's Coffee",
        logoId: "logo",
        logoKey: "platform/sponsors/logo.png",
        startsOn: new Date("2026-09-01"),
        endsOn: new Date("2026-09-30"),
      },
    });
    for (const id of ["p1", "p2"]) {
      await prisma.sponsorPlay.create({
        data: {
          id,
          sponsorId: sponsor.id,
          screenId: screen.id,
          day: new Date("2026-09-02"),
          airedAt: new Date("2026-09-02T15:00:00Z"),
          durationSeconds: 15,
        },
      });
    }

    const response = await get("sponsors", "?from=2026-09-01&to=2026-09-02");

    expect(await rows(response)).toEqual([`Joe's Coffee,2026-09-02,${org.name},Lobby,Front,2,30`]);
  });

  it("is not for Support, who do not see Breaks", async () => {
    await expect(get("sponsors")).rejects.toThrow("NOT_FOUND");
  });
});

describe("the network plays export", () => {
  it("adds up each campaign's plays by day and screen, for a Manager", async () => {
    platformRole = "MANAGER";
    const { org, screen } = await place();
    const campaign = await networkCampaign({ name: "Vote", advertiser: "Friends of Pat" });
    await prisma.networkPlay.createMany({
      data: ["p1", "p2"].map((id) => ({
        id,
        campaignId: campaign.id,
        screenId: screen.id,
        customer: org.name,
        location: "Lobby",
        screen: "Front",
        day: new Date("2026-09-02"),
        airedAt: new Date("2026-09-02T15:00:00Z"),
        durationSeconds: 15,
      })),
    });

    // Renamed and moved since: the report says where it was shown.
    await prisma.screen.update({ where: { id: screen.id }, data: { name: "Back" } });

    const response = await get("network", "?from=2026-09-01&to=2026-09-02");

    expect(await rows(response)).toEqual([
      `2026-09-02,Vote,Friends of Pat,${org.name},Lobby,Front,2,0.5`,
    ]);
  });

  it("downloads one campaign, with its total", async () => {
    platformRole = "MANAGER";
    const { org, screen } = await place();
    const vote = await networkCampaign({ name: "Vote", advertiser: "Friends of Pat" });
    const fair = await networkCampaign({ name: "Fair", advertiser: "County" });
    await prisma.networkPlay.createMany({
      data: [
        { id: "p1", campaignId: vote.id, day: "2026-09-01" },
        { id: "p2", campaignId: vote.id, day: "2026-09-02" },
        { id: "p3", campaignId: fair.id, day: "2026-09-02" },
      ].map(({ id, campaignId, day }) => ({
        id,
        campaignId,
        screenId: screen.id,
        customer: org.name,
        location: "Lobby",
        screen: "Front",
        day: new Date(day),
        airedAt: new Date(`${day}T15:00:00Z`),
        durationSeconds: 90,
      })),
    });

    const response = await get("network", `?from=2026-09-01&to=2026-09-02&campaign=${vote.id}`);

    expect(await rows(response)).toEqual([
      `2026-09-01,Vote,Friends of Pat,${org.name},Lobby,Front,1,1.5`,
      `2026-09-02,Vote,Friends of Pat,${org.name},Lobby,Front,1,1.5`,
      "Total,Vote,Friends of Pat,,,,2,3",
    ]);
  });

  it("is not for Support, who do not see Network campaigns", async () => {
    await expect(get("network")).rejects.toThrow("NOT_FOUND");
  });
});

describe("who may export", () => {
  it.each(["devices", "outages", "sponsors", "network"])("refuses %s to a customer", async (report) => {
    platformRole = null;
    await expect(get(report)).rejects.toThrow("NOT_FOUND");
  });

  it("answers 404 for a report that does not exist", async () => {
    expect((await get("passwords")).status).toBe(404);
  });
});
