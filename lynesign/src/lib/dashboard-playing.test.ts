import { randomUUID } from "node:crypto";
import type { MediaKind } from "@prisma/client";
import { beforeAll, describe, it, expect } from "vitest";

import { getPlayingToday } from "@/lib/dashboard-playing";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

beforeAll(seedPlans);

// Mid afternoon in every US zone, so "today" does not depend on when this runs.
const NOW = new Date("2026-06-15T20:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

async function setup() {
  const { org } = await makeOrg({ subscription: { planKey: "GROWTH", status: "ACTIVE" } });
  const organizationId = org.id;

  const screenAt = async (placeName: string, timeZone = "America/Chicago") => {
    const place =
      (await prisma.location.findFirst({ where: { organizationId, name: placeName } })) ??
      (await prisma.location.create({
        data: { organizationId, name: placeName, timeZone },
      }));
    const screen = await prisma.screen.create({
      data: { organizationId, locationId: place.id, name: `${placeName} ${randomUUID()}` },
    });
    return screen.id;
  };

  const media = async (
    name: string,
    kind: MediaKind = "IMAGE",
    extra: { thumbnailKey?: string; previewKey?: string; archivedAt?: Date } = {},
  ) => {
    const asset = await prisma.mediaAsset.create({
      data: {
        organizationId,
        kind,
        name,
        status: "READY",
        storageKey: `org/${organizationId}/${name}/original`,
        ...extra,
      },
    });
    return asset.id;
  };

  const play = (
    screenId: string,
    mediaAssetId: string | null,
    { times = 1, airedAt = minutesAgo(60), durationSeconds = 10 } = {},
  ) =>
    prisma.playbackEvent.createMany({
      data: Array.from({ length: times }, () => ({
        id: randomUUID(),
        organizationId,
        screenId,
        mediaAssetId,
        source: "PLAYLIST",
        airedAt,
        durationSeconds,
      })),
    });

  return { organizationId, screenAt, media, play };
}

describe("getPlayingToday", () => {
  it("is empty when nothing has played", async () => {
    const { organizationId } = await setup();

    expect(await getPlayingToday(organizationId, NOW)).toEqual({
      totalPlays: 0,
      tiles: [],
      byLocation: [],
    });
  });

  it("ranks the media by plays, with its screens and places", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    const [houston, houston2, austin] = [
      await screenAt("Houston"),
      await screenAt("Houston"),
      await screenAt("Austin"),
    ];
    const menu = await media("menu", "IMAGE", { thumbnailKey: "menu-thumb.webp" });
    const promo = await media("promo", "IMAGE", { thumbnailKey: "promo-thumb.webp" });
    await play(houston, promo, { times: 2 });
    await play(houston2, promo);
    await play(austin, promo);
    await play(austin, menu);

    const playing = await getPlayingToday(organizationId, NOW);

    expect(playing.totalPlays).toBe(5);
    expect(playing.tiles.map((tile) => [tile.name, tile.plays, tile.screens])).toEqual([
      ["promo", 4, 3],
      ["menu", 1, 1],
    ]);
    expect(playing.tiles[0].locations).toEqual(["Austin", "Houston"]);
    expect(playing.tiles[0].imageUrl).toContain("promo-thumb.webp");
    expect(playing.tiles[0].previewUrl).toBeNull();
  });

  it("calls a tile live when a play of it ended in the last five minutes", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    const screen = await screenAt("Houston");
    // Started twenty minutes ago, and ran until four minutes ago.
    const long = await media("long");
    await play(screen, long, { airedAt: minutesAgo(20), durationSeconds: 16 * 60 });
    const old = await media("old");
    await play(screen, old, { airedAt: minutesAgo(6), durationSeconds: 10 });

    const { tiles } = await getPlayingToday(organizationId, NOW);

    expect(Object.fromEntries(tiles.map((tile) => [tile.name, tile.live]))).toEqual({
      long: true,
      old: false,
    });
  });

  it("never sends a video itself, only its poster and preview", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    const screen = await screenAt("Houston");
    await play(
      screen,
      await media("ready", "VIDEO", { thumbnailKey: "ready.webp", previewKey: "ready.mp4" }),
      { times: 2 },
    );
    await play(screen, await media("bare", "VIDEO"));

    const [ready, bare] = (await getPlayingToday(organizationId, NOW)).tiles;

    expect(ready.imageUrl).toContain("ready.webp");
    expect(ready.previewUrl).toContain("ready.mp4");
    expect(bare.imageUrl).toBeNull();
    expect(bare.previewUrl).toBeNull();
  });

  it("shows the picture itself when it has no thumbnail yet", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    await play(await screenAt("Houston"), await media("fresh"));

    const [tile] = (await getPlayingToday(organizationId, NOW)).tiles;

    expect(tile.imageUrl).toContain("original");
  });

  it("keeps five tiles and leaves removed media out of them, but not out of the count", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    const screen = await screenAt("Houston");
    await play(screen, await media("gone", "IMAGE", { archivedAt: NOW }), { times: 9 });
    for (const [index, name] of ["a", "b", "c", "d", "e", "f"].entries()) {
      await play(screen, await media(name), { times: 7 - index });
    }
    await play(screen, null);

    const playing = await getPlayingToday(organizationId, NOW);

    expect(playing.tiles.map((tile) => tile.name)).toEqual(["a", "b", "c", "d", "e"]);
    expect(playing.totalPlays).toBe(9 + 7 + 6 + 5 + 4 + 3 + 2 + 1);
  });

  it("counts plays by location, the four busiest and the rest as Other", async () => {
    const { organizationId, screenAt, play } = await setup();
    for (const [name, times] of [
      ["A", 6],
      ["B", 5],
      ["C", 4],
      ["D", 3],
      ["E", 2],
      ["F", 1],
    ] as const) {
      await play(await screenAt(name), null, { times });
    }

    const { byLocation } = await getPlayingToday(organizationId, NOW);

    expect(byLocation).toEqual([
      { name: "A", plays: 6 },
      { name: "B", plays: 5 },
      { name: "C", plays: 4 },
      { name: "D", plays: 3 },
      { name: "Other", plays: 3 },
    ]);
  });

  it("gives each location its own today, however far apart they are", async () => {
    const { organizationId, screenAt, play } = await setup();
    const york = await screenAt("New York", "America/New_York");
    const angeles = await screenAt("Los Angeles", "America/Los_Angeles");
    const unset = await screenAt("Unset", "UTC");
    // One in the morning of the 15th in New York, ten at night of the 14th in LA.
    const now = new Date("2026-06-15T05:00:00.000Z");
    const at = (iso: string) => ({ airedAt: new Date(iso) });
    await play(york, null, at("2026-06-15T04:30:00.000Z"));
    await play(york, null, at("2026-06-15T03:00:00.000Z")); // the 14th there
    await play(angeles, null, at("2026-06-15T04:30:00.000Z"));
    await play(angeles, null, at("2026-06-14T06:00:00.000Z")); // the 13th there
    await play(unset, null, at("2026-06-14T23:00:00.000Z")); // the 14th there

    const { byLocation } = await getPlayingToday(organizationId, now);

    expect(byLocation).toEqual([
      { name: "Los Angeles", plays: 1 },
      { name: "New York", plays: 1 },
    ]);
  });

  it("counts only today where the screen is, and only this organization", async () => {
    const { organizationId, screenAt, media, play } = await setup();
    const screen = await screenAt("Houston");
    const asset = await media("ad");
    await play(screen, asset, { airedAt: minutesAgo(30) });
    // 03:00 UTC on the 15th is still the 14th in Chicago.
    await play(screen, asset, { airedAt: new Date("2026-06-15T03:00:00.000Z") });
    const other = await setup();
    await other.play(await other.screenAt("Elsewhere"), null, { times: 3 });

    const playing = await getPlayingToday(organizationId, NOW);

    expect(playing.totalPlays).toBe(1);
    expect(playing.byLocation).toEqual([{ name: "Houston", plays: 1 }]);
  });
});
