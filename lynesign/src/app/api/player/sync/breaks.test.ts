/**
 * What the sync answer says about breaks. Apart from `sync.test.ts` because it
 * needs no object storage: signing a link asks nothing of the server.
 */

import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { logger } from "@/lib/logging";
import { hashDeviceToken } from "@/lib/pairing";
import { storage } from "@/lib/storage";
import { clearBreaks, seedForecast, sponsor, winterHaven } from "@/test/helpers/breaks";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

beforeAll(seedPlans);

beforeEach(async () => {
  await clearBreaks();
  await seedForecast(new Date());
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

/** A paired screen in Winter Haven with a playlist of one web page. */
async function makeScreen() {
  const { org } = await makeOrg();
  const organizationId = org.id;
  const token = `sync-breaks-${randomUUID()}`;
  const location = await winterHaven(organizationId);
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
    },
  });
  const change = (data: Parameters<typeof prisma.screen.update>[0]["data"]) =>
    prisma.screen.update({ where: { id: screen.id }, data });
  return { org, location, playlist, screen, token, change };
}

async function sync(token: string) {
  const { GET } = await import("@/app/api/player/sync/route");
  const res = await GET(
    new NextRequest("http://x/api/player/sync", { headers: { authorization: `Bearer ${token}` } }),
  );
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /api/player/sync -- breaks", () => {
  it("sends the breaks beside a playlist", async () => {
    const acme = await sponsor();
    const { token, playlist } = await makeScreen();

    const body = await sync(token);

    expect(body.playlist.id).toBe(playlist.id);
    expect(body.breaks).toMatchObject({
      everySeconds: 180,
      seconds: 15,
      card: { place: "Winter Haven" },
      sponsors: [{ id: acme.id, logo: { mediaId: acme.logoId } }],
    });
  });

  it("sends them beside a campaign's playlist", async () => {
    const { org, token, screen, playlist, change } = await makeScreen();
    await change({ playlistId: null });
    await prisma.campaign.create({
      data: {
        organizationId: org.id,
        name: "Holiday",
        playlistId: playlist.id,
        startsAt: new Date(Date.now() - 3_600_000),
        endsAt: new Date(Date.now() + 3_600_000),
        screens: { create: { organizationId: org.id, screenId: screen.id } },
      },
    });

    const body = await sync(token);

    expect(body.source).toBe("campaign");
    expect(body.breaks).not.toBeNull();
  });

  it("sends none to a screen with breaks switched off", async () => {
    const { token, change } = await makeScreen();
    await change({ breaksEnabled: false });

    const body = await sync(token);

    expect(body.source).toBe("playlist");
    expect(body.breaks).toBeNull();
  });

  it("sends them to a screen with no playlist, to show on their own", async () => {
    const { token, change } = await makeScreen();
    await change({ playlistId: null });

    const body = await sync(token);

    expect(body.source).toBe("none");
    expect(body.breaks).toMatchObject({ card: { place: "Winter Haven" } });
  });

  it("sends them with a playlist that has nothing to show", async () => {
    const { token, playlist } = await makeScreen();
    await prisma.playlistItem.deleteMany({ where: { playlistId: playlist.id } });

    const body = await sync(token);

    expect(body.playlist.items).toEqual([]);
    expect(body.breaks).toMatchObject({ card: { place: "Winter Haven" } });
  });

  it("sends none with a canvas", async () => {
    const { org, token, change } = await makeScreen();
    const organizationId = org.id;
    const asset = await prisma.mediaAsset.create({
      data: {
        organizationId,
        kind: "IMAGE",
        status: "READY",
        name: "poster",
        storageKey: `org/${organizationId}/poster.png`,
      },
    });
    const canvas = await prisma.canvas.create({
      data: { organizationId, name: "Wall", width: 1920, height: 1080 },
    });
    const panel = await prisma.panel.create({
      data: { organizationId, canvasId: canvas.id, x: 0, y: 0, width: 960, height: 540 },
    });
    const frame = await prisma.frame.create({
      data: { organizationId, panelId: panel.id, type: "PICTURE" },
    });
    await prisma.content.create({
      data: {
        organizationId,
        frameId: frame.id,
        picture: { create: { organizationId, mode: "fill", mediaAssetId: asset.id } },
      },
    });
    await change({ canvasId: canvas.id });

    expect(await sync(token)).toMatchObject({ source: "canvas", breaks: null });
  });

  it("sends none to a blocked organization", async () => {
    const { org, token } = await makeScreen();
    await prisma.organization.update({ where: { id: org.id }, data: { suspendedAt: new Date() } });

    expect(await sync(token)).toMatchObject({ source: "none", breaks: null });
  });

  it("sends none without weather", async () => {
    const { token, location } = await makeScreen();
    await prisma.location.update({
      where: { id: location.id },
      data: { city: null, latitude: null, longitude: null, matchedPlace: null },
    });

    const body = await sync(token);

    expect(body.source).toBe("playlist");
    expect(body.breaks).toBeNull();
  });

  it("still serves the content when the breaks fail, and logs why", async () => {
    await sponsor();
    const { token, playlist } = await makeScreen();
    // The playlist is a web page, so the logo is the only link signed.
    vi.spyOn(storage, "createDownloadUrl").mockRejectedValue(new Error("storage is down"));
    const logged = vi.spyOn(logger, "error").mockImplementation(() => {});

    const body = await sync(token);

    expect(body.playlist.id).toBe(playlist.id);
    expect(body.playlist.items).toHaveLength(1);
    expect(body.breaks).toBeNull();
    expect(logged).toHaveBeenCalledWith(expect.anything(), "breaks failed");
  });
});
