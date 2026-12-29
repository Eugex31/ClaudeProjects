import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";
import { clearBreaks, seedForecast, sponsor, winterHaven } from "@/test/helpers/breaks";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

const rand = () => Math.random().toString(36).slice(2);

async function callEvents(token: string | undefined, body: unknown): Promise<Response> {
  const { POST } = await import("@/app/api/player/events/route");
  return POST(
    new NextRequest("http://x/api/player/events", {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    }),
  );
}

async function seed(token: string) {
  const org = await prisma.organization.create({
    data: { name: "Events", slug: `events-${Date.now()}-${rand()}` },
  });
  const loc = await prisma.location.create({
    data: { organizationId: org.id, name: "L" },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: loc.id,
      name: "Lobby",
      status: "ONLINE",
      deviceTokenHash: hashDeviceToken(token),
    },
  });
  const otherScreen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: loc.id,
      name: "Back",
      status: "ONLINE",
      deviceTokenHash: hashDeviceToken(`${token}-other-${rand()}`),
    },
  });
  const asset = await prisma.mediaAsset.create({
    data: { organizationId: org.id, kind: "IMAGE", status: "READY", name: "poster" },
  });
  return { org, loc, screen, otherScreen, asset };
}

function event(overrides: Record<string, unknown>) {
  return {
    id: `evt-${rand()}`,
    screenId: "replace-me",
    mediaAssetId: null,
    playlistId: null,
    campaignId: null,
    scheduleRuleId: null,
    source: "playlist",
    airedAt: new Date().toISOString(),
    durationSeconds: 15,
    ...overrides,
  };
}

describe("POST /api/player/events", () => {
  it("accepts a valid 3-event batch and stores scoped rows", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { org, screen, asset } = await seed(token);

    const batch = {
      events: [
        event({ screenId: screen.id, mediaAssetId: asset.id }),
        event({ screenId: screen.id, mediaAssetId: asset.id }),
        event({ screenId: screen.id, mediaAssetId: null }),
      ],
    };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 3, duplicates: 0, dropped: 0 });

    const rows = await prisma.playbackEvent.findMany({
      where: { id: { in: batch.events.map((e) => e.id) } },
      orderBy: { id: "asc" },
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.organizationId).toBe(org.id);
      expect(row.screenId).toBe(screen.id);
    }
    const withAsset = rows.filter((r) => r.mediaAssetId === asset.id);
    expect(withAsset).toHaveLength(2);
    expect(rows.filter((r) => r.mediaAssetId === null)).toHaveLength(1);
  });

  it("is idempotent when the same batch is replayed", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen, asset } = await seed(token);

    const batch = {
      events: [
        event({ screenId: screen.id, mediaAssetId: asset.id }),
        event({ screenId: screen.id, mediaAssetId: asset.id }),
        event({ screenId: screen.id }),
      ],
    };

    const first = await callEvents(token, batch);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ accepted: 3, duplicates: 0, dropped: 0 });

    const before = await prisma.playbackEvent.count();
    const replay = await callEvents(token, batch);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ accepted: 0, duplicates: 3, dropped: 0 });
    expect(await prisma.playbackEvent.count()).toBe(before);
  });

  it("rejects a batch of more than 500 events with 413", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);

    const batch = {
      events: Array.from({ length: 501 }, () => event({ screenId: screen.id })),
    };

    const before = await prisma.playbackEvent.count();
    const res = await callEvents(token, batch);
    expect(res.status).toBe(413);
    expect(await prisma.playbackEvent.count()).toBe(before);
  });

  it("rejects a batch that names another screen with 400 and writes nothing", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen, otherScreen } = await seed(token);

    const batch = {
      events: [
        event({ screenId: screen.id }),
        event({ screenId: otherScreen.id }),
        event({ screenId: screen.id }),
      ],
    };

    const before = await prisma.playbackEvent.count();
    const res = await callEvents(token, batch);
    expect(res.status).toBe(400);
    expect(await prisma.playbackEvent.count()).toBe(before);
    const stored = await prisma.playbackEvent.findMany({
      where: { id: { in: batch.events.map((e) => e.id) } },
    });
    expect(stored).toHaveLength(0);
  });

  it("nulls a mediaAssetId that does not resolve in the organization", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);

    const foreignAssetId = `c${rand()}${rand()}${rand()}`.slice(0, 25);
    const batch = {
      events: [event({ screenId: screen.id, mediaAssetId: foreignAssetId })],
    };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });

    const row = await prisma.playbackEvent.findFirst({
      where: { id: batch.events[0].id },
    });
    expect(row?.mediaAssetId).toBeNull();
  });

  it("stores a canvas airing with its canvas id", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { org, screen } = await seed(token);
    const canvas = await prisma.canvas.create({
      data: { organizationId: org.id, name: "Menu", width: 1920, height: 1080 },
    });

    const batch = {
      events: [event({ screenId: screen.id, source: "canvas", canvasId: canvas.id })],
    };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });

    const row = await prisma.playbackEvent.findFirst({
      where: { id: batch.events[0].id, organizationId: org.id },
    });
    expect(row?.source).toBe("canvas");
    expect(row?.canvasId).toBe(canvas.id);
  });

  it("stores null for another organization's canvas id", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { org, screen } = await seed(token);
    const other = await seed(`events-${Date.now()}-${rand()}`);
    const foreignCanvas = await prisma.canvas.create({
      data: { organizationId: other.org.id, name: "Theirs", width: 1920, height: 1080 },
    });

    const batch = {
      events: [event({ screenId: screen.id, source: "canvas", canvasId: foreignCanvas.id })],
    };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });

    const row = await prisma.playbackEvent.findFirst({
      where: { id: batch.events[0].id, organizationId: org.id },
    });
    expect(row).not.toBeNull();
    expect(row?.canvasId).toBeNull();
  });

  it("drops an event outside the ingest window and keeps an in-window one", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);

    const stale = event({
      screenId: screen.id,
      airedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const fresh = event({ screenId: screen.id });
    const batch = { events: [stale, fresh] };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 1 });

    expect(
      await prisma.playbackEvent.findFirst({ where: { id: stale.id } }),
    ).toBeNull();
    expect(
      await prisma.playbackEvent.findFirst({ where: { id: fresh.id } }),
    ).not.toBeNull();
  });

  it("rejects a body whose declared content-length exceeds the cap with 413 and stores nothing", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);
    const before = await prisma.playbackEvent.count();

    const { POST } = await import("@/app/api/player/events/route");
    const res = await POST(
      new NextRequest("http://x/api/player/events", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-length": String(2 * 1024 * 1024),
        },
        body: JSON.stringify({ events: [event({ screenId: screen.id })] }),
      }),
    );

    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ type: "payload_too_large" });
    expect(await prisma.playbackEvent.count()).toBe(before);
  });

  it("returns all-dropped for a batch entirely outside the ingest window and inserts nothing", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);
    const before = await prisma.playbackEvent.count();

    const stale = () =>
      event({
        screenId: screen.id,
        airedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
      });
    const batch = { events: [stale(), stale(), stale()] };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 0, duplicates: 0, dropped: 3 });
    expect(await prisma.playbackEvent.count()).toBe(before);
    const stored = await prisma.playbackEvent.findMany({
      where: { id: { in: batch.events.map((e) => e.id) } },
    });
    expect(stored).toHaveLength(0);
  });

  it("counts a duplicate id within a single batch as one insert and one duplicate", async () => {
    const token = `events-${Date.now()}-${rand()}`;
    const { screen } = await seed(token);

    const shared = event({ screenId: screen.id });
    const batch = { events: [shared, { ...shared }] };

    const res = await callEvents(token, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 1, dropped: 0 });

    const stored = await prisma.playbackEvent.findMany({ where: { id: shared.id } });
    expect(stored).toHaveLength(1);
  });

  it("rejects a request with no Authorization header with 401", async () => {
    const res = await callEvents(undefined, { events: [event({})] });
    expect(res.status).toBe(401);
    expect(await res.json()).toHaveProperty("title");
  });
});

describe("POST /api/player/events with break plays", () => {
  beforeEach(clearBreaks);
  afterEach(clearBreaks);

  /** 2 AM UTC two days ago: the evening before in the US, the same day in Tokyo. */
  function lateEvening(): { airedAt: string; utcDay: string; dayBefore: string } {
    const at = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    at.setUTCHours(2, 0, 0, 0);
    const before = new Date(at.getTime() - 24 * 60 * 60 * 1000);
    return {
      airedAt: at.toISOString(),
      utcDay: at.toISOString().slice(0, 10),
      dayBefore: before.toISOString().slice(0, 10),
    };
  }

  /** A break record as a player sends it: a sponsor and no content ids. */
  const breakEvent = (screenId: string, sponsorId: string, over: Record<string, unknown> = {}) => ({
    id: `evt-${rand()}`,
    screenId,
    source: "break",
    sponsorId,
    airedAt: new Date().toISOString(),
    durationSeconds: 15,
    ...over,
  });

  async function setUp(location: Parameters<typeof winterHaven>[1] = {}) {
    const token = `breaks-${Date.now()}-${rand()}`;
    const seeded = await seed(token);
    const here = await winterHaven(seeded.org.id, location);
    await prisma.screen.update({ where: { id: seeded.screen.id }, data: { locationId: here.id } });
    return { ...seeded, token, acme: await sponsor() };
  }

  const dayOfOnlyPlay = async () => {
    const plays = await prisma.sponsorPlay.findMany();
    expect(plays).toHaveLength(1);
    return plays[0].day.toISOString().slice(0, 10);
  };

  it("stores a sponsor play and no playback event", async () => {
    const { token, screen, acme } = await setUp();
    const aired = breakEvent(screen.id, acme.id);

    const res = await callEvents(token, { events: [aired] });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });
    expect(await prisma.sponsorPlay.findMany()).toEqual([
      {
        id: aired.id,
        sponsorId: acme.id,
        screenId: screen.id,
        day: expect.any(Date),
        airedAt: new Date(aired.airedAt),
        durationSeconds: 15,
      },
    ]);
    expect(await prisma.playbackEvent.count({ where: { screenId: screen.id } })).toBe(0);
  });

  it("dates a play in the time zone of the screen's forecast", async () => {
    const { token, screen, acme } = await setUp({ timeZone: "Asia/Tokyo" });
    await seedForecast(new Date(), "America/New_York");
    const { airedAt, dayBefore } = lateEvening();

    await callEvents(token, { events: [breakEvent(screen.id, acme.id, { airedAt })] });

    expect(await dayOfOnlyPlay()).toBe(dayBefore);
  });

  it("dates a play in the location's time zone when there is no forecast", async () => {
    const { token, screen, acme } = await setUp({ timeZone: "America/Chicago" });
    const { airedAt, dayBefore } = lateEvening();

    await callEvents(token, { events: [breakEvent(screen.id, acme.id, { airedAt })] });

    expect(await dayOfOnlyPlay()).toBe(dayBefore);
  });

  it("dates a play in UTC, and keeps the batch, when the location's zone is unknown", async () => {
    const { token, screen, acme } = await setUp({ timeZone: "Nowhere/Special" });
    const { airedAt, utcDay } = lateEvening();

    const res = await callEvents(token, {
      events: [breakEvent(screen.id, acme.id, { airedAt })],
    });

    expect(res.status).toBe(200);
    expect(await dayOfOnlyPlay()).toBe(utcDay);
  });

  it("counts a batch sent twice once", async () => {
    const { token, screen, asset, acme } = await setUp();
    const batch = {
      events: [
        breakEvent(screen.id, acme.id),
        event({ screenId: screen.id, mediaAssetId: asset.id }),
      ],
    };

    await callEvents(token, batch);
    const replay = await callEvents(token, batch);

    expect(await replay.json()).toEqual({ accepted: 0, duplicates: 2, dropped: 0 });
    expect(await prisma.sponsorPlay.count()).toBe(1);
  });

  it("drops a break with an unknown or no sponsor and keeps the rest of the batch", async () => {
    const { token, screen, asset, acme } = await setUp();
    const content = event({ screenId: screen.id, mediaAssetId: asset.id });
    const known = breakEvent(screen.id, acme.id);
    const unknown = breakEvent(screen.id, `c${"0".repeat(24)}`);
    const none = breakEvent(screen.id, acme.id, { sponsorId: undefined });

    const res = await callEvents(token, { events: [unknown, content, none, known] });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 2, duplicates: 0, dropped: 2 });
    expect((await prisma.sponsorPlay.findMany()).map((p) => p.id)).toEqual([known.id]);
    const stored = await prisma.playbackEvent.findMany({ where: { screenId: screen.id } });
    expect(stored.map((e) => e.id)).toEqual([content.id]);
  });
});
