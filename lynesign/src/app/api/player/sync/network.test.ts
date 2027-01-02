/** What the sync answer says about network campaigns. */

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { networkCampaign } from "@/test/helpers/network";
import { makeOrg } from "@/test/helpers/orgs";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

beforeEach(async () => {
  await resetDb();
  await seedPlans();
});

async function makeScreen() {
  const { org } = await makeOrg();
  const organizationId = org.id;
  const token = `sync-network-${randomUUID()}`;
  const location = await prisma.location.create({ data: { organizationId, name: "Shop" } });
  const playlist = await prisma.playlist.create({ data: { organizationId, name: "Main" } });
  const asset = await prisma.mediaAsset.create({
    data: { organizationId, kind: "WEB", status: "READY", name: "menu", url: "https://example.com" },
  });
  await prisma.playlistItem.create({
    data: { organizationId, playlistId: playlist.id, mediaAssetId: asset.id, position: 0 },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId,
      locationId: location.id,
      name: "Lobby",
      deviceTokenHash: hashDeviceToken(token),
      playlistId: playlist.id,
      breaksEnabled: false,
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

describe("GET /api/player/sync -- network campaigns", () => {
  it("sends them in a field of their own, also with weather breaks off", async () => {
    const vote = await networkCampaign();
    const { token } = await makeScreen();

    const body = await sync(token);

    expect(body.breaks).toBeNull();
    expect(body.network.ads).toMatchObject([{ id: vote.id }]);
  });

  it("sends none when no campaign is for the screen", async () => {
    const { token } = await makeScreen();

    expect((await sync(token)).network).toBeNull();
  });

  it("sends them to a screen with nothing to play, but never to a suspended customer", async () => {
    const vote = await networkCampaign();
    const { org, screen, token } = await makeScreen();

    await prisma.organization.update({
      where: { id: org.id },
      data: { suspendedAt: new Date() },
    });
    expect((await sync(token)).network).toBeNull();

    await prisma.organization.update({ where: { id: org.id }, data: { suspendedAt: null } });
    await prisma.screen.update({ where: { id: screen.id }, data: { playlistId: null } });
    expect((await sync(token)).network.ads).toMatchObject([{ id: vote.id }]);
  });
});
