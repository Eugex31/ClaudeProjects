/** What the sync answer says about trivia. Like `breaks.test.ts`, it needs no storage. */

import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";
import { clearBreaks, winterHaven } from "@/test/helpers/breaks";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";
import { clearTrivia, question } from "@/test/helpers/trivia";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

beforeAll(seedPlans);

beforeEach(async () => {
  await clearBreaks();
  await clearTrivia();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("no network in tests"))),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearBreaks();
  await clearTrivia();
});

/** A paired screen with no weather, and a playlist of `items` web pages. */
async function makeScreen(items = 1) {
  const { org } = await makeOrg();
  const organizationId = org.id;
  const token = `sync-trivia-${randomUUID()}`;
  const location = await winterHaven(organizationId, { matchedPlace: null });
  const playlist = await prisma.playlist.create({ data: { organizationId, name: "Main" } });
  if (items > 0) {
    const asset = await prisma.mediaAsset.create({
      data: { organizationId, kind: "WEB", status: "READY", name: "menu", url: "https://example.com" },
    });
    await prisma.playlistItem.create({
      data: { organizationId, playlistId: playlist.id, mediaAssetId: asset.id, position: 0 },
    });
  }
  await prisma.screen.create({
    data: {
      organizationId,
      locationId: location.id,
      name: "Lobby",
      deviceTokenHash: hashDeviceToken(token),
      playlistId: playlist.id,
    },
  });
  return token;
}

async function sync(token: string) {
  const { GET } = await import("@/app/api/player/sync/route");
  const res = await GET(
    new NextRequest("http://x/api/player/sync", { headers: { authorization: `Bearer ${token}` } }),
  );
  expect(res.status).toBe(200);
  return res.json();
}

describe("GET /api/player/sync -- trivia", () => {
  it("sends the questions beside a playlist, with no weather", async () => {
    const asked = await question();

    const body = await sync(await makeScreen());

    expect(body.breaks).toBeNull();
    expect(body.trivia.questions).toMatchObject([{ id: asked.id }]);
  });

  it("sends them to a screen with nothing to play", async () => {
    const asked = await question();

    const body = await sync(await makeScreen(0));

    expect(body.trivia.questions).toMatchObject([{ id: asked.id }]);
  });
});
