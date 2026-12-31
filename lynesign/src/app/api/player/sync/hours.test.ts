import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { hashDeviceToken } from "@/lib/pairing";
import { makeOrg } from "@/test/helpers/orgs";

vi.stubEnv("APP_ENCRYPTION_KEY", "test-key-please-change");

const week = (open: number) => [null, [open, 1080], null, null, null, null, null];

async function hoursSentTo(location: object, screen: object = {}) {
  const { org } = await makeOrg();
  const { id: locationId } = await prisma.location.create({
    data: { organizationId: org.id, name: "L", ...location },
  });
  const token = `hours-${locationId}`;
  await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId,
      name: "Front",
      deviceTokenHash: hashDeviceToken(token),
      ...screen,
    },
  });
  const { GET } = await import("@/app/api/player/sync/route");
  const res = await GET(
    new NextRequest("http://x/api/player/sync", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  return (await res.json()).hours;
}

describe("the hours a player is sent", () => {
  const houston = { timeZone: "America/Chicago", hours: week(600) };

  it("are its location's, by the location's clock", async () => {
    expect(await hoursSentTo(houston)).toEqual({ timeZone: "America/Chicago", week: week(600) });
  });

  it("are its own when it has its own", async () => {
    expect(await hoursSentTo(houston, { hours: week(0) })).toEqual({
      timeZone: "America/Chicago",
      week: week(0),
    });
  });

  it.each([
    ["no hours set", { timeZone: "America/Chicago" }],
    ["no time zone", { hours: week(600) }],
    ["hours it cannot read", { timeZone: "America/Chicago", hours: ["x"] }],
  ])("are none with %s, so that it stays on", async (_why, location) => {
    expect(await hoursSentTo(location)).toBeNull();
  });
});
