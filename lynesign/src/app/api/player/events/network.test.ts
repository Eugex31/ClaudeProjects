/** How a showing of a network campaign is recorded. */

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
  const token = `events-network-${randomUUID()}`;
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Shop", timeZone: "America/Chicago" },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      name: "Lobby",
      deviceTokenHash: hashDeviceToken(token),
    },
  });
  return { org, screen, token };
}

async function send(token: string, events: unknown[]) {
  const { POST } = await import("@/app/api/player/events/route");
  const res = await POST(
    new NextRequest("http://x/api/player/events", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ events }),
    }),
  );
  expect(res.status).toBe(200);
  return res.json();
}

describe("POST /api/player/events -- network campaigns", () => {
  it("records a showing once, with where the screen is and its day there, not as a play", async () => {
    const vote = await networkCampaign();
    const { org, screen, token } = await makeScreen();
    // The evening before in Chicago, an hour ago at most so that it is taken.
    const airedAt = new Date(Date.now() - 60_000);
    const event = {
      id: "showing-1",
      screenId: screen.id,
      source: "network",
      adId: vote.id,
      airedAt: airedAt.toISOString(),
      durationSeconds: 15,
    };

    expect(await send(token, [event])).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });
    expect(await send(token, [event])).toEqual({ accepted: 0, duplicates: 1, dropped: 0 });

    const local = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
    expect(await prisma.networkPlay.findMany()).toEqual([
      {
        id: "showing-1",
        campaignId: vote.id,
        screenId: screen.id,
        customer: org.name,
        location: "Shop",
        screen: "Lobby",
        day: new Date(`${local.format(airedAt)}T00:00:00Z`),
        airedAt,
        durationSeconds: 15,
      },
    ]);
    expect(await prisma.playbackEvent.count()).toBe(0);
  });

  it("still records a showing of a campaign deleted since", async () => {
    const vote = await networkCampaign({ archivedAt: new Date() });
    const { screen, token } = await makeScreen();

    const answer = await send(token, [
      {
        id: "showing-3",
        screenId: screen.id,
        source: "network",
        adId: vote.id,
        airedAt: new Date().toISOString(),
        durationSeconds: 15,
      },
    ]);

    expect(answer).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });
  });

  it("drops one that names no campaign there is", async () => {
    const { screen, token } = await makeScreen();

    const answer = await send(token, [
      {
        id: "showing-2",
        screenId: screen.id,
        source: "network",
        adId: "cnosuchcampaign00",
        airedAt: new Date().toISOString(),
        durationSeconds: 15,
      },
    ]);

    expect(answer).toEqual({ accepted: 0, duplicates: 0, dropped: 1 });
  });
});
