/**
 * Which token a Pi's assignment may end: the one that Pi was given, wherever it
 * is now, and no other. Checked through the routes a Pi and a player use.
 */

import { NextRequest } from "next/server";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

import { POST as checkin } from "@/app/api/player/checkin/route";
import { GET as sync } from "@/app/api/player/sync/route";
import { prisma } from "@/lib/db/root";
import type { CheckInReply } from "@/lib/devices/types";
import { hashDeviceToken, newDeviceToken } from "@/lib/pairing";
import {
  assignDevice,
  createLicenseCode,
  enrolDevice,
  retireDevice,
  unassignDevice,
} from "@/lib/platform/devices";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({
    user: { id: "admin-tokens", email: "admin@x.test", platformRole: "OWNER" },
  }),
}));

async function addScreen(name = "Front") {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby", timeZone: "America/New_York" },
  });
  return prisma.screen.create({
    data: { organizationId: org.id, locationId: location.id, name },
  });
}

let serials = 0;
/** An enrolled Pi and the key it checks in with. */
async function addPi() {
  serials += 1;
  const serial = `tok${serials}-${Date.now()}`;
  const key = `key-${serial}`;
  const { id } = await prisma.device.create({ data: { serial, keyHash: hashDeviceToken(key) } });
  return { id, serial, key };
}

async function checkIn(pi: { serial: string; key: string }, screenId: string | null = null) {
  const res = await checkin(
    new NextRequest("http://x/api/player/checkin", {
      method: "POST",
      headers: { authorization: `Bearer ${pi.key}` },
      body: JSON.stringify({
        serial: pi.serial,
        model: "Raspberry Pi 4",
        osVersion: "13",
        playerVersion: "1.0.0",
        uptimeSeconds: 60,
        temperatureC: null,
        throttled: null,
        freeBytes: null,
        network: { type: "ethernet", ip: null },
        tv: null,
        screenId,
        failedVersion: null,
      }),
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as CheckInReply;
}

function tokenOf(answer: CheckInReply): string {
  if (answer.screen.kind !== "use") throw new Error(`expected use, got ${answer.screen.kind}`);
  return answer.screen.deviceToken;
}

/** 200 while the token plays its screen, 401 once it has been ended. */
const plays = async (token: string) =>
  (
    await sync(
      new NextRequest("http://x/api/player/sync", {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
  ).status;

/** A screen that a player which is no Pi of this test is showing. */
async function shownScreen() {
  const screen = await addScreen();
  const { raw, hash } = newDeviceToken();
  await prisma.screen.update({
    where: { id: screen.id },
    data: { deviceTokenHash: hash, status: "ONLINE" },
  });
  return { id: screen.id, token: raw };
}

/** A Pi that has been given a screen and has checked in once for its token. */
async function playingPi() {
  const screen = await addScreen();
  const pi = await addPi();
  await assignDevice(pi.id, { screenId: screen.id });
  const token = tokenOf(await checkIn(pi));
  return { screen, pi, token };
}

beforeAll(seedPlans);

beforeEach(async () => {
  await prisma.licenseCode.deleteMany();
  await prisma.device.deleteMany();
});

describe("a Pi whose screen moved to another Pi", () => {
  it.each([
    ["retired", retireDevice],
    ["unassigned", unassignDevice],
  ])("stops playing when it is %s, and the other still gets the screen", async (_label, end) => {
    const { screen, pi: old, token } = await playingPi();
    const next = await addPi();
    await assignDevice(next.id, { screenId: screen.id }, true);
    // Until the new one checks in, the old one carries on.
    expect(await plays(token)).toBe(200);

    expect(await end(old.id)).toEqual({});

    expect(await plays(token)).toBe(401);
    expect(await plays(tokenOf(await checkIn(next)))).toBe(200);
  });

  it("plays on if it is given the screen back before the other checks in", async () => {
    const { screen, pi: old, token } = await playingPi();
    const next = await addPi();
    await assignDevice(next.id, { screenId: screen.id }, true);

    await assignDevice(old.id, { screenId: screen.id }, true);

    expect(await plays(token)).toBe(200);
    expect((await checkIn(old, screen.id)).screen).toEqual({ kind: "keep" });
  });

  it("is sent a new token if the other had checked in before it got the screen back", async () => {
    const { screen, pi: old, token } = await playingPi();
    const next = await addPi();
    await assignDevice(next.id, { screenId: screen.id }, true);
    await checkIn(next);
    await assignDevice(old.id, { screenId: screen.id }, true);
    expect(await plays(token)).toBe(401);

    expect(await plays(tokenOf(await checkIn(old, screen.id)))).toBe(200);
  });
});

describe("a Pi that has not yet reported the screen it was given", () => {
  it("stops playing when it is unassigned, and stays stopped when retired", async () => {
    const { pi, token } = await playingPi();

    await unassignDevice(pi.id);
    expect(await plays(token)).toBe(401);
    await retireDevice(pi.id);
    expect(await plays(token)).toBe(401);
  });

  it("stops playing when it is retired", async () => {
    const { pi, token } = await playingPi();

    await retireDevice(pi.id);

    expect(await plays(token)).toBe(401);
    expect(await prisma.device.findUniqueOrThrow({ where: { id: pi.id } })).toMatchObject({
      screenTokenHash: null,
    });
  });
});

describe("a Pi given a screen something else is playing", () => {
  it.each([
    ["retired", (id: string) => retireDevice(id)],
    ["unassigned", (id: string) => unassignDevice(id)],
    ["moved", async (id: string) => assignDevice(id, { screenId: (await addScreen()).id })],
  ])("leaves that player working when it is %s before checking in", async (_label, act) => {
    const shown = await shownScreen();
    const spare = await addPi();
    await assignDevice(spare.id, { screenId: shown.id }, true);

    expect(await act(spare.id)).toEqual({});

    expect(await plays(shown.token)).toBe(200);
  });
});

describe("a Pi moved away and back before its next check-in", () => {
  it("is sent a new token, not told to keep the ended one", async () => {
    const { screen, pi, token } = await playingPi();
    const other = await addScreen("Other");

    await assignDevice(pi.id, { screenId: other.id });
    expect(await plays(token)).toBe(401);
    await assignDevice(pi.id, { screenId: screen.id });

    expect(await plays(tokenOf(await checkIn(pi, screen.id)))).toBe(200);
  });

  it("is sent a token for a screen that has none, whatever it reports", async () => {
    const screen = await addScreen();
    const pi = await addPi();
    await assignDevice(pi.id, { screenId: screen.id });

    expect((await checkIn(pi, screen.id)).screen.kind).toBe("use");
  });
});

describe("enrolment", () => {
  async function enrol(serial: string, screenToken: string | null) {
    const made = await createLicenseCode(null);
    if (!("code" in made)) throw new Error(made.error);
    const enrolled = await enrolDevice({ code: made.code, serial, screenToken });
    const { id } = await prisma.device.findUniqueOrThrow({ where: { serial } });
    return { id, serial, key: enrolled!.deviceKey };
  }

  it("remembers the token a paired Pi already holds", async () => {
    const shown = await shownScreen();
    const pi = await enrol(`paired-${Date.now()}`, shown.token);

    expect((await checkIn(pi, shown.id)).screen).toEqual({ kind: "keep" });
    await retireDevice(pi.id);
    expect(await plays(shown.token)).toBe(401);
  });

  it("keeps the row of a serial it has seen, with what the team wrote on it", async () => {
    const serial = `bench-${Date.now()}`;
    const bench = await enrol(serial, null);
    await prisma.device.update({ where: { id: bench.id }, data: { tag: "PI-7" } });

    const onSite = await enrol(serial, null);

    expect(onSite.id).toBe(bench.id);
    expect(await prisma.device.findUniqueOrThrow({ where: { id: bench.id } })).toMatchObject({
      tag: "PI-7",
      screenId: null,
      retiredAt: null,
      keyHash: hashDeviceToken(onSite.key),
    });
  });

  it("forgets the token of a Pi enrolled again without it", async () => {
    const shown = await shownScreen();
    const serial = `again-${Date.now()}`;
    const first = await enrol(serial, shown.token);

    await enrol(serial, "a-token-of-nothing");

    expect(await prisma.device.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
      screenTokenHash: null,
    });
  });
});
