import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/analytics/export/route";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { ForbiddenError } from "@/lib/errors";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

let organizationId = "";
let refused = false;
vi.mock("@/lib/auth/context", () => ({
  requireApiRole: async (action: string) => {
    if (refused || action !== "analytics.view") throw new ForbiddenError("No.");
    return { organizationId, db: forOrg(organizationId) };
  },
}));

const get = (query: string) => GET(new Request(`http://x/api/analytics/export${query}`));

beforeEach(async () => {
  await resetDb();
  await seedPlans();
  refused = false;
});

describe("GET /api/analytics/export", () => {
  it("downloads the plays of the dates, location and screen asked for", async () => {
    const { org } = await makeOrg();
    organizationId = org.id;
    const location = await prisma.location.create({ data: { organizationId, name: "Lobby" } });
    const screen = (name: string) =>
      prisma.screen.create({ data: { organizationId, locationId: location.id, name } });
    const [front, back] = [await screen("Front"), await screen("Back")];
    for (const [id, screenId] of [["a", front.id], ["b", back.id]] as const) {
      await prisma.playbackEvent.create({
        data: {
          id: `route-${id}-${organizationId}`,
          organizationId,
          screenId,
          source: "playlist",
          airedAt: new Date("2026-09-02T12:00:00Z"),
          durationSeconds: 90,
        },
      });
    }

    const response = await get(`?from=2026-09-01&to=2026-09-02&screen=${front.id}`);

    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="lynesign-plays-2026-09-01-to-2026-09-02.csv"',
    );
    const text = await response.text();
    expect(text).toContain("Date,Location,Screen,Media,Played from,Plays,Minutes\r\n");
    expect(text).toContain("2026-09-02,Lobby,Front,Unattributed,Playlist,1,1.5\r\n");
    expect(text).not.toContain("Back");
  });

  it("downloads one piece of content, with its total", async () => {
    const { org } = await makeOrg();
    organizationId = org.id;
    const location = await prisma.location.create({ data: { organizationId, name: "Lobby" } });
    const screen = await prisma.screen.create({
      data: { organizationId, locationId: location.id, name: "Front" },
    });
    const media = (name: string) =>
      prisma.mediaAsset.create({ data: { organizationId, kind: "IMAGE", status: "READY", name } });
    const [poster, menu] = [await media("Poster"), await media("Menu")];
    const plays = [
      [poster.id, "2026-09-01"],
      [poster.id, "2026-09-02"],
      [menu.id, "2026-09-02"],
    ];
    for (const [i, [mediaAssetId, date]] of plays.entries()) {
      await prisma.playbackEvent.create({
        data: {
          id: `one-${i}-${organizationId}`,
          organizationId,
          screenId: screen.id,
          mediaAssetId,
          source: "playlist",
          airedAt: new Date(`${date}T12:00:00Z`),
          durationSeconds: 90,
        },
      });
    }

    const response = await get(`?from=2026-09-01&to=2026-09-02&content=${poster.id}`);

    expect((await response.text()).trim().split("\r\n").slice(1)).toEqual([
      "2026-09-01,Lobby,Front,Poster,Playlist,1,1.5",
      "2026-09-02,Lobby,Front,Poster,Playlist,1,1.5",
      "Total,,,Poster,,2,3",
    ]);
  });

  it("refuses someone who may not see Analytics", async () => {
    refused = true;

    expect((await get("")).status).toBe(403);
  });
});
