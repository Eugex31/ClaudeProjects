import { describe, it, expect, beforeAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

beforeAll(seedPlans);

/** A paired screen with an assigned playlist. A web item needs no object storage. */
async function makeScreen(options: Parameters<typeof makeOrg>[0] = {}) {
  const { org } = await makeOrg(options);
  const organizationId = org.id;
  const token = `sync-access-${randomUUID()}`;
  const loc = await prisma.location.create({ data: { organizationId, name: "L" } });
  const playlist = await prisma.playlist.create({ data: { organizationId, name: "Main" } });
  const asset = await prisma.mediaAsset.create({
    data: { organizationId, kind: "WEB", status: "READY", name: "dashboard", url: "https://example.com" },
  });
  await prisma.playlistItem.create({
    data: { organizationId, playlistId: playlist.id, mediaAssetId: asset.id, position: 0 },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId,
      locationId: loc.id,
      name: "Lobby",
      deviceTokenHash: hashDeviceToken(token),
      playlistId: playlist.id,
    },
  });
  return { org, screen, token };
}

async function sync(token: string) {
  const { GET } = await import("@/app/api/player/sync/route");
  const res = await GET(
    new NextRequest("http://x/api/player/sync", { headers: { authorization: `Bearer ${token}` } }),
  );
  expect(res.status).toBe(200);
  return res.json();
}

const noContent = (screenId: string) => ({
  source: "none",
  playlist: null,
  canvas: null,
  campaign: null,
  schedule: null,
  screenId,
});

const setSuspendedAt = (id: string, suspendedAt: Date | null) =>
  prisma.organization.update({ where: { id }, data: { suspendedAt } });

describe("GET /api/player/sync -- blocked accounts", () => {
  it("serves no content while suspended and restores it on reactivation", async () => {
    const { org, screen, token } = await makeScreen();
    expect((await sync(token)).source).toBe("playlist");

    await setSuspendedAt(org.id, new Date());
    expect(await sync(token)).toMatchObject(noContent(screen.id));

    await setSuspendedAt(org.id, null);
    expect((await sync(token)).source).toBe("playlist");
  });

  it("serves no content once the trial has ended", async () => {
    const { screen, token } = await makeScreen({
      subscription: { planKey: "TRIAL", status: "TRIALING", trialEndsAt: new Date(Date.now() - 1000) },
    });

    expect(await sync(token)).toMatchObject(noContent(screen.id));
  });

  it("still accepts a heartbeat from a suspended organization's screen", async () => {
    const { token } = await makeScreen({ suspendedAt: new Date() });
    const { POST } = await import("@/app/api/player/heartbeat/route");

    const res = await POST(
      new NextRequest("http://x/api/player/heartbeat", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }),
    );

    expect(res.status).toBe(200);
  });
});
