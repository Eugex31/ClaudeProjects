/** A wrong pairing code is a guess, and one address gets ten. */

import { NextRequest } from "next/server";
import { describe, it, expect, beforeEach } from "vitest";

import { POST } from "@/app/api/player/pair/route";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

beforeEach(async () => {
  await resetDb();
  await seedPlans();
});

const pair = (pairingCode: string, address: string) =>
  POST(
    new NextRequest("http://x/api/player/pair", {
      method: "POST",
      headers: { "x-forwarded-for": address },
      body: JSON.stringify({ pairingCode }),
    }),
  );

async function screenWith(pairingCode: string) {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby" },
  });
  return prisma.screen.create({
    data: { organizationId: org.id, locationId: location.id, name: "Front", pairingCode },
  });
}

describe("POST /api/player/pair attempt limit", () => {
  it("refuses an address after ten wrong codes, even with a right one", async () => {
    await screenWith("RIGHT234");
    for (let i = 0; i < 10; i += 1) expect((await pair("WRONG234", "203.0.113.30")).status).toBe(404);

    const refused = await pair("RIGHT234", "203.0.113.30");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({
      type: "too_many_tries",
      detail: "Too many tries. Wait 15 minutes and try again.",
    });
    expect((await pair("RIGHT234", "203.0.113.31")).status).toBe(200);
  });

  it("does not count a code that paired", async () => {
    for (let i = 0; i < 12; i += 1) {
      await screenWith(`GOOD${i}`);
      expect((await pair(`GOOD${i}`, "203.0.113.32")).status).toBe(200);
    }
  });
});
