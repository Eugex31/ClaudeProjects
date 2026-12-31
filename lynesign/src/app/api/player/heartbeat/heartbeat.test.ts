import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

const rand = () => Math.random().toString(36).slice(2);
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");
const PREVIOUS = { source: "playlist", playlistId: "before" };

async function callHeartbeat(
  token: string,
  body?: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const { POST } = await import("@/app/api/player/heartbeat/route");
  return POST(
    new NextRequest("http://x/api/player/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...headers },
      body,
    }),
  );
}

/** A paired screen that has already reported once, long ago. */
async function seed() {
  const token = `hb-${Date.now()}-${rand()}`;
  const org = await prisma.organization.create({
    data: { name: "Heartbeat", slug: `hb-${Date.now()}-${rand()}` },
  });
  const loc = await prisma.location.create({
    data: { organizationId: org.id, name: "L" },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: loc.id,
      name: "Lobby",
      status: "OFFLINE",
      deviceTokenHash: hashDeviceToken(token),
      lastSeenAt: LONG_AGO,
      nowPlaying: PREVIOUS,
      nowPlayingAt: LONG_AGO,
      lowSpace: true,
    },
  });
  const reload = () => prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
  return { token, reload };
}

async function expectOnlyLiveness(res: Response, reload: Awaited<ReturnType<typeof seed>>["reload"]) {
  expect(res.status).toBe(200);
  const row = await reload();
  expect(row.status).toBe("ONLINE");
  expect(row.lastSeenAt!.getTime()).toBeGreaterThan(LONG_AGO.getTime());
  expect(row.nowPlaying).toEqual(PREVIOUS);
  expect(row.nowPlayingAt).toEqual(LONG_AGO);
  expect(row.lowSpace).toBe(true);
}

describe("POST /api/player/heartbeat", () => {
  it("stores that the screen is asleep, until a beat that does not say so", async () => {
    const { token, reload } = await seed();

    await callHeartbeat(token, JSON.stringify({ asleep: true }));
    expect((await reload()).asleep).toBe(true);

    // A browser player, or a Pi on an older version, never says it sleeps.
    await callHeartbeat(token, JSON.stringify({ lowSpace: false }));
    expect((await reload()).asleep).toBe(false);
  });

  it("stores nowPlaying and lowSpace", async () => {
    const { token, reload } = await seed();

    const res = await callHeartbeat(
      token,
      JSON.stringify({
        nowPlaying: { source: "canvas", canvasId: "cnv", playlistId: null, name: "spoofed" },
        lowSpace: false,
      }),
    );

    expect(res.status).toBe(200);
    const row = await reload();
    expect(row.nowPlaying).toEqual({ source: "canvas", canvasId: "cnv", playlistId: null });
    expect(row.nowPlayingAt).not.toBeNull();
    expect(row.nowPlayingAt!.getTime()).toBeGreaterThan(LONG_AGO.getTime());
    expect(row.lowSpace).toBe(false);
  });

  it("still accepts a heartbeat with no body", async () => {
    const { token, reload } = await seed();
    await expectOnlyLiveness(await callHeartbeat(token), reload);
  });

  it("ignores a malformed body but records the heartbeat", async () => {
    const { token, reload } = await seed();
    await expectOnlyLiveness(await callHeartbeat(token, "{not json"), reload);
    await expectOnlyLiveness(
      await callHeartbeat(token, JSON.stringify({ nowPlaying: { source: "bogus" }, lowSpace: false })),
      reload,
    );
  });

  it("ignores an oversized body but records the heartbeat", async () => {
    const { token, reload } = await seed();
    const res = await callHeartbeat(token, JSON.stringify({ lowSpace: false }), {
      "content-length": String(64 * 1024),
    });
    await expectOnlyLiveness(res, reload);
  });
});
