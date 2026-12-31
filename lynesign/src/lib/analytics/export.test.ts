import { beforeEach, describe, expect, it } from "vitest";

import { getPlaysExport } from "@/lib/analytics/export";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

const range = {
  from: new Date("2026-09-01T00:00:00Z"),
  to: new Date("2026-09-05T00:00:00Z"),
};

let organizationId = "";
let made = 0;

async function fixture() {
  const { org } = await makeOrg();
  organizationId = org.id;
  const location = await prisma.location.create({
    data: { organizationId, name: "Lobby", timeZone: "America/Chicago" },
  });
  const screen = await prisma.screen.create({
    data: { organizationId, locationId: location.id, name: "Front" },
  });
  const playlist = await prisma.playlist.create({ data: { organizationId, name: "Loop" } });
  const media = await prisma.mediaAsset.create({
    data: {
      organizationId,
      name: "Welcome",
      kind: "IMAGE",
      storageKey: `k-${organizationId}`,
      mimeType: "image/png",
      sizeBytes: 1,
    },
  });
  return { location, screen, playlist, media };
}

function play(screenId: string, airedAt: string, over: Record<string, unknown> = {}) {
  made += 1;
  return prisma.playbackEvent.create({
    data: {
      id: `export-${made}-${Date.now()}`,
      organizationId,
      screenId,
      source: "playlist",
      airedAt: new Date(airedAt),
      durationSeconds: 30,
      ...over,
    },
  });
}

beforeEach(async () => {
  await resetDb();
  await seedPlans();
});

describe("getPlaysExport", () => {
  it("adds up each day, screen, media and source, with their names", async () => {
    const { screen, playlist, media } = await fixture();
    const from = { mediaAssetId: media.id, playlistId: playlist.id };
    await play(screen.id, "2026-09-02T15:00:00Z", from);
    await play(screen.id, "2026-09-03T02:00:00Z", from); // still the 2nd in Chicago
    await play(screen.id, "2026-09-03T15:00:00Z", from);

    expect(await getPlaysExport(organizationId, range)).toEqual([
      {
        date: "2026-09-02",
        location: "Lobby",
        screen: "Front",
        media: "Welcome",
        playedFrom: "Playlist: Loop",
        plays: 2,
        seconds: 60,
      },
      {
        date: "2026-09-03",
        location: "Lobby",
        screen: "Front",
        media: "Welcome",
        playedFrom: "Playlist: Loop",
        plays: 1,
        seconds: 30,
      },
    ]);
  });

  it("names a schedule rule with no name after what it plays", async () => {
    const { screen, playlist } = await fixture();
    const rule = await prisma.scheduleRule.create({
      data: {
        organizationId,
        playlistId: playlist.id,
        daysOfWeek: [1],
        startMinute: 0,
        endMinute: 60,
      },
    });
    await play(screen.id, "2026-09-02T15:00:00Z", { source: "schedule", scheduleRuleId: rule.id });

    const [row] = await getPlaysExport(organizationId, range);

    expect(row).toMatchObject({ media: "Unattributed", playedFrom: "Schedule: Loop" });
  });

  it("keeps a removed screen's plays, and another organization's out", async () => {
    const mine = await fixture();
    await play(mine.screen.id, "2026-09-02T15:00:00Z");
    await prisma.screen.update({ where: { id: mine.screen.id }, data: { archivedAt: new Date() } });
    const myId = organizationId;
    const theirs = await fixture();
    await play(theirs.screen.id, "2026-09-02T15:00:00Z");

    const rows = await getPlaysExport(myId, range);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ screen: "Front", playedFrom: "Playlist", plays: 1 });
  });
});
