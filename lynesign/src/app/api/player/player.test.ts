import { describe, it, expect, vi } from "vitest";
import { prisma } from "@/lib/db/root";
import { NextRequest } from "next/server";
import { generatePairingCode, hashDeviceToken } from "@/lib/pairing";
import { randomUUID } from "node:crypto";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

/** A screen with a pairing code, held by a LyneSign Pi. */
async function heldScreen() {
  const org = await prisma.organization.create({
    data: { name: "P", slug: `race-${randomUUID()}` },
  });
  const loc = await prisma.location.create({ data: { organizationId: org.id, name: "L" } });
  const screen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: loc.id,
      name: "Lobby",
      pairingCode: generatePairingCode(),
    },
  });
  const device = await prisma.device.create({
    data: { serial: `pi-${org.id}`, screenId: screen.id },
  });
  return { org, loc, screen, device };
}

async function pairWith(pairingCode: string) {
  const { POST: pair } = await import("@/app/api/player/pair/route");
  return pair(
    new NextRequest("http://x/api/player/pair", {
      method: "POST",
      body: JSON.stringify({ pairingCode }),
    }),
  );
}

/** Answers once a query on this database is waiting for a row another holds. */
async function somethingWaits() {
  for (;;) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("player protocol", () => {
  it("pairs a screen by code, then heartbeats with the token", async () => {
    const org = await prisma.organization.create({ data: { name: "P", slug: `p-${Date.now()}` } });
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "L" } });
    const screen = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: loc.id,
        name: "Lobby",
        pairingCode: "ABCD2345",
        status: "UNPAIRED",
      },
    });

    const { POST: pair } = await import("@/app/api/player/pair/route");
    const pairRes = await pair(
      new NextRequest("http://x/api/player/pair", {
        method: "POST",
        body: JSON.stringify({ pairingCode: "ABCD2345" }),
      }),
    );
    const pairBody = await pairRes.json();
    expect(pairRes.status).toBe(200);
    expect(pairBody.screenId).toBe(screen.id);

    const { POST: hb } = await import("@/app/api/player/heartbeat/route");
    const hbRes = await hb(
      new NextRequest("http://x/api/player/heartbeat", {
        method: "POST",
        headers: { authorization: `Bearer ${pairBody.deviceToken}` },
      }),
    );
    expect(hbRes.status).toBe(200);
    const after = await prisma.screen.findUnique({ where: { id: screen.id } });
    expect(after?.status).toBe("ONLINE");
    expect(after?.pairingCode).toBeNull();
  });

  it("takes the screen from a LyneSign Pi when another device pairs with its code", async () => {
    const org = await prisma.organization.create({ data: { name: "P", slug: `held-${Date.now()}` } });
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "L" } });
    const screen = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: loc.id,
        name: "Lobby",
        pairingCode: "HELD2345",
        status: "ONLINE",
        deviceTokenHash: hashDeviceToken(`the-pi-token-${org.id}`),
      },
    });
    const device = await prisma.device.create({
      data: { serial: `pi-${org.id}`, screenId: screen.id },
    });

    const { POST: pair } = await import("@/app/api/player/pair/route");
    const res = await pair(
      new NextRequest("http://x/api/player/pair", {
        method: "POST",
        body: JSON.stringify({ pairingCode: "HELD2345" }),
      }),
    );
    expect(res.status).toBe(200);
    const { deviceToken } = await res.json();

    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.screenId).toBeNull();
    expect(
      await prisma.auditLog.findMany({ where: { targetType: "Device", targetId: device.id } }),
    ).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "SYSTEM",
        action: "device.unassign",
        metadata: { screenId: screen.id },
      }),
    ]);

    const { POST: hb } = await import("@/app/api/player/heartbeat/route");
    const beat = (token: string) =>
      hb(
        new NextRequest("http://x/api/player/heartbeat", {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
    expect((await beat(deviceToken)).status).toBe(200);
    expect((await beat(`the-pi-token-${org.id}`)).status).toBe(401);
  });

  it("leaves a Pi the team is moving elsewhere with its new screen", async () => {
    const { org, loc, screen, device } = await heldScreen();
    const other = await prisma.screen.create({
      data: { organizationId: org.id, locationId: loc.id, name: "Hall" },
    });

    let paired!: ReturnType<typeof pairWith>;
    await prisma.$transaction(async (tx) => {
      await tx.device.update({ where: { id: device.id }, data: { screenId: other.id } });
      paired = pairWith(screen.pairingCode!);
      await somethingWaits();
    });

    expect((await paired).status).toBe(200);
    const after = await prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(after.screenId).toBe(other.id);
    expect(await prisma.auditLog.count({ where: { targetId: device.id } })).toBe(0);
  });

  it("locks the device before the screen, as a check-in does", async () => {
    const { screen, device } = await heldScreen();

    let paired!: ReturnType<typeof pairWith>;
    // A check-in: the device row first, then the screen's token.
    await prisma.$transaction(async (tx) => {
      await tx.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
      paired = pairWith(screen.pairingCode!);
      await somethingWaits();
      await tx.screen.update({
        where: { id: screen.id },
        data: { deviceTokenHash: hashDeviceToken(`check-in-${device.id}`) },
      });
    });

    const res = await paired;
    expect(res.status).toBe(200);
    const { deviceToken } = await res.json();
    const after = await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
    expect(after.deviceTokenHash).toBe(hashDeviceToken(deviceToken));
  });

  it("rejects an unknown pairing code with 404", async () => {
    const { POST: pair } = await import("@/app/api/player/pair/route");
    const res = await pair(
      new NextRequest("http://x/api/player/pair", {
        method: "POST",
        body: JSON.stringify({ pairingCode: "ZZZZ9999" }),
      }),
    );
    expect(res.status).toBe(404);
  });
});

describe("a removed screen", () => {
  async function plainScreen(data: { deviceTokenHash?: string; archivedAt?: Date } = {}) {
    const { screen, device } = await heldScreen();
    await prisma.device.delete({ where: { id: device.id } });
    return prisma.screen.update({ where: { id: screen.id }, data });
  }

  it("is not paired by a code that was being used as it was removed", async () => {
    const screen = await plainScreen();
    let pairing!: Promise<Response>;

    await prisma.$transaction(
      async (tx) => {
        await tx.screen.update({ where: { id: screen.id }, data: { archivedAt: new Date() } });
        pairing = pairWith(screen.pairingCode!);
        await somethingWaits();
      },
      { timeout: 15_000 },
    );

    expect((await pairing).status).toBe(404);
    const after = await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
    expect(after.deviceTokenHash).toBeNull();
  });

  it("is not answered to a player still holding its token", async () => {
    const token = `token-${randomUUID()}`;
    await plainScreen({ deviceTokenHash: hashDeviceToken(token), archivedAt: new Date() });
    const { POST: heartbeat } = await import("@/app/api/player/heartbeat/route");

    const res = await heartbeat(
      new NextRequest("http://x/api/player/heartbeat", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }),
    );

    expect(res.status).toBe(401);
  });
});
