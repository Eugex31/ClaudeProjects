/** An enrolled Pi reports once a minute and is told what to do. */

import { NextRequest } from "next/server";
import { describe, it, expect, beforeEach } from "vitest";

import { POST } from "@/app/api/player/checkin/route";
import { POST as pair } from "@/app/api/player/pair/route";
import { GET as sync } from "@/app/api/player/sync/route";
import { prisma } from "@/lib/db/root";
import { checkIn } from "@/lib/devices/checkin";
import type { CheckInReply, DeviceReport } from "@/lib/devices/types";
import { UnauthorizedError } from "@/lib/errors";
import { generatePairingCode, hashDeviceToken } from "@/lib/pairing";
import { makeOrg } from "@/test/helpers/orgs";
import { longBody } from "@/test/helpers/long-body";

const KEY = "the-device-key";
const MINUTE = 60_000;

const report = (over: Partial<DeviceReport> = {}): DeviceReport => ({
  serial: "10000000abcdef01",
  model: "Raspberry Pi 5 Model B Rev 1.0",
  osVersion: "Debian GNU/Linux 12 (bookworm)",
  playerVersion: "20261230.1200",
  uptimeSeconds: 3600,
  temperatureC: 48.5,
  throttled: 0,
  freeBytes: 12_000_000_000,
  network: { type: "wifi", ip: "192.168.1.20" },
  tv: { make: "SAM", model: "QBR55", width: 1920, height: 1080 },
  screenId: null,
  failedVersion: null,
  ...over,
});

function post(body: unknown, key: string | null = KEY) {
  return POST(
    new NextRequest("http://x/api/player/checkin", {
      method: "POST",
      headers: key === null ? {} : { authorization: `Bearer ${key}` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

/** Checks in and answers the reply, failing the test if refused. */
async function reply(over: Partial<DeviceReport> = {}) {
  const res = await post(report(over));
  expect(res.status).toBe(200);
  return (await res.json()) as CheckInReply;
}

function addDevice(data: { screenId?: string; retiredAt?: Date; command?: string; commandAt?: Date } = {}) {
  return prisma.device.create({
    data: { serial: "10000000abcdef01", keyHash: hashDeviceToken(KEY), ...data },
  });
}

async function addScreen(timeZone = "America/New_York") {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby", timeZone },
  });
  return prisma.screen.create({
    data: { organizationId: org.id, locationId: location.id, name: "Front", pollIntervalSeconds: 45 },
  });
}

const device = () => prisma.device.findUniqueOrThrow({ where: { serial: "10000000abcdef01" } });

const syncStatus = async (token: string) =>
  (
    await sync(
      new NextRequest("http://x/api/player/sync", {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
  ).status;

function tokenOf(answer: CheckInReply): string {
  if (answer.screen.kind !== "use") throw new Error(`expected use, got ${answer.screen.kind}`);
  return answer.screen.deviceToken;
}

beforeEach(async () => {
  await prisma.device.deleteMany();
});

describe("POST /api/player/checkin", () => {
  it.each([
    ["no key", null],
    ["an unknown key", "another-key"],
    ["the key's hash", "hash"],
  ])("answers 401 for %s", async (_label, key) => {
    await addDevice();
    const res = await post(report(), key === "hash" ? hashDeviceToken(KEY) : key);
    expect(res.status).toBe(401);
    expect((await res.json()).type).toBe("unauthorized");
    expect((await device()).lastSeenAt).toBeNull();
  });

  it("keeps the memory a Pi reports, and does without from one that does not say", async () => {
    await addDevice();

    await reply({ memoryBytes: 3_980_000_000 });
    expect((await device()).report).toMatchObject({ memoryBytes: 3_980_000_000 });

    await reply();
    expect((await device()).report).not.toHaveProperty("memoryBytes");
  });

  it("answers 401 for a retired device", async () => {
    await addDevice({ retiredAt: new Date() });
    expect((await post(report())).status).toBe(401);
    expect((await device()).lastSeenAt).toBeNull();
  });

  it.each([
    ["no body", ""],
    ["text that is not JSON", "not json"],
    ["a list", []],
    ["a missing field", { ...report(), playerVersion: undefined }],
    ["a missing nullable field", { ...report(), tv: undefined }],
    ["a text temperature", { ...report(), temperatureC: "48" }],
    ["a negative free space", { ...report(), freeBytes: -1 }],
    ["an unknown network type", { ...report(), network: { type: "lte", ip: null } }],
    ["half a TV", { ...report(), tv: { make: "SAM" } }],
    ["a model of 201 characters", { ...report(), model: "a".repeat(201) }],
    ["more than 8 KB", { ...report(), padding: "a".repeat(8 * 1024) }],
    ["more than 8 KB of two byte characters", { ...report(), padding: "é".repeat(4 * 1024) }],
  ])("answers 400 for %s and records nothing", async (_label, body) => {
    await addDevice();
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).type).toBe("validation_error");
    expect(await device()).toMatchObject({ lastSeenAt: null, report: null });
  });

  /** A check-in whose body has no declared length. */
  function streamed(key: string) {
    const { body, kilobytesRead } = longBody();
    const init = {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body,
      duplex: "half" as const,
    };
    return { req: new NextRequest("http://x/api/player/checkin", init), kilobytesRead };
  }

  it("stops reading a report past 8 KB", async () => {
    await addDevice();
    const { req, kilobytesRead } = streamed(KEY);

    expect((await POST(req)).status).toBe(400);

    expect(kilobytesRead()).toBeLessThan(16);
  });

  it("reads no body from a caller whose key it does not know", async () => {
    await addDevice();
    const { req } = streamed("another-key");

    expect((await POST(req)).status).toBe(401);

    expect(req.bodyUsed).toBe(false);
  });

  it("stores the report and when it came, without fields it does not know", async () => {
    await addDevice();
    const before = Date.now();
    const res = await post({ ...report(), extra: "no" });
    expect(res.status).toBe(200);
    const row = await device();
    expect(row.report).toEqual(report());
    expect(row.lastSeenAt!.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("drops NUL characters, which the database cannot hold", async () => {
    await addDevice();
    await reply({ tv: { make: "SAM\u0000", model: "\u0000", width: 0, height: 0 } });
    expect((await device()).report).toMatchObject({ tv: { make: "SAM", model: "" } });
  });

  it("replaces half a character, which the database cannot hold either", async () => {
    await addDevice();
    await reply({ tv: { make: "SAM\ud800", model: "\udc00QB", width: 0, height: 0 } });
    expect((await device()).report).toMatchObject({ tv: { make: "SAM\ufffd", model: "\ufffdQB" } });
  });

  it("answers no screen, command, release or time zone to an unassigned Pi", async () => {
    await addDevice();
    expect(await reply({ screenId: "a-screen-it-had" })).toEqual({
      ok: true,
      screen: { kind: "none" },
      timeZone: null,
      command: null,
      release: null,
    });
  });

  it.each([
    ["has no screen yet", null],
    ["plays another screen", "another-screen"],
  ])("hands a token to an assigned Pi that %s", async (_label, screenId) => {
    const screen = await addScreen();
    await addDevice({ screenId: screen.id });
    const answer = await reply({ screenId });
    expect(answer.screen).toEqual({
      kind: "use",
      screenId: screen.id,
      deviceToken: expect.any(String),
      pollIntervalSeconds: 45,
    });
    const row = await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
    expect(row.deviceTokenHash).toBe(hashDeviceToken(tokenOf(answer)));
    expect(await syncStatus(tokenOf(answer))).toBe(200);
  });

  it("keeps the token of a Pi that already plays its screen", async () => {
    const screen = await addScreen();
    await addDevice({ screenId: screen.id });
    const first = tokenOf(await reply());
    expect((await reply({ screenId: screen.id })).screen).toEqual({ kind: "keep" });
    expect(await syncStatus(first)).toBe(200);
  });

  it("replaces a token whose reply was lost", async () => {
    const screen = await addScreen();
    await addDevice({ screenId: screen.id });
    const lost = tokenOf(await reply());
    const second = tokenOf(await reply());
    expect(await syncStatus(lost)).toBe(401);
    expect(await syncStatus(second)).toBe(200);
  });

  it("leaves a pairing code the customer is holding", async () => {
    const screen = await addScreen();
    await prisma.screen.update({ where: { id: screen.id }, data: { pairingCode: "KEEP2345" } });
    await addDevice({ screenId: screen.id });
    await reply();
    const row = await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
    expect(row.pairingCode).toBe("KEEP2345");
    await prisma.screen.update({ where: { id: screen.id }, data: { pairingCode: null } });
  });

  it.each([
    ["America/Chicago", "America/Chicago"],
    // The Pi looks a zone up by its exact name.
    ["america/chicago", "America/Chicago"],
    ["US/Central", "America/Chicago"],
    ["UTC", null],
    ["utc", null],
    ["Etc/UTC", null],
    ["GMT", null],
    ["Eastern", null],
  ])("answers the time zone of a location on %s as %s", async (stored, answered) => {
    const screen = await addScreen(stored);
    await addDevice({ screenId: screen.id });
    expect((await reply()).timeZone).toBe(answered);
  });

  it("gives no screen to a Pi whose screen its customer deleted", async () => {
    const screen = await addScreen();
    await addDevice({ screenId: screen.id });
    await prisma.screen.delete({ where: { id: screen.id } });
    expect((await reply({ screenId: screen.id })).screen).toEqual({ kind: "none" });
  });

  it.each(["restart-player", "reboot"] as const)("hands out %s once", async (command) => {
    await addDevice({ command, commandAt: new Date(Date.now() - 14 * MINUTE) });
    expect((await reply()).command).toBe(command);
    expect(await device()).toMatchObject({ command: null, commandAt: null });
    expect((await reply()).command).toBeNull();
  });
});

describe("checkIn", () => {
  const given = new Date("2026-12-30T12:00:00.000Z");
  const after = (ms: number) => new Date(given.getTime() + ms);

  it("hands out a command a moment short of 15 minutes old", async () => {
    const row = await addDevice({ command: "reboot", commandAt: given });
    expect((await checkIn(row, report(), after(15 * MINUTE - 1))).command).toBe("reboot");
  });

  it("drops a command 15 minutes old", async () => {
    const row = await addDevice({ command: "reboot", commandAt: given });
    expect((await checkIn(row, report(), after(15 * MINUTE))).command).toBeNull();
    expect(await device()).toMatchObject({ command: null, commandAt: null });
  });

  it("hands a command to only one of two check-ins at once", async () => {
    const row = await addDevice({ command: "reboot", commandAt: given });
    const replies = await Promise.all([1, 2].map(() => checkIn(row, report(), after(MINUTE))));
    expect(replies.map((r) => r.command).filter(Boolean)).toEqual(["reboot"]);
  });
});

describe("checkIn with a release offered", () => {
  const VERSION = "20261231.0900";
  /** A moment in New York on a winter day, when it is five hours behind UTC. */
  const newYork = (time: string) => new Date(`2026-12-30T${time}:00.000-05:00`);
  const noon = newYork("12:00");

  async function offered(
    data: { screenId?: string; installNow?: boolean; releaseOrderedAt?: Date } = {},
  ) {
    const release = await prisma.release.upsert({
      where: { version: VERSION },
      update: {},
      create: { version: VERSION, storageKey: "platform/releases/test.lsrelease", sizeBytes: 10 },
    });
    const row = await prisma.device.create({
      data: {
        serial: "10000000abcdef01",
        keyHash: hashDeviceToken(KEY),
        releaseId: release.id,
        releaseOrderedAt: newYork("11:59"),
        ...data,
      },
    });
    return { release, row };
  }

  const due = {
    id: expect.any(String),
    version: VERSION,
    url: expect.stringContaining("platform/releases/test.lsrelease"),
  };

  it("offers it to an unassigned Pi at once", async () => {
    const { release, row } = await offered();
    expect((await checkIn(row, report(), noon)).release).toEqual({ ...due, id: release.id });
  });

  it.each([
    ["01:59", false],
    ["02:00", true],
    ["03:59", true],
    ["04:00", false],
  ])("at %s where the screen is, offers it: %s", async (time, offers) => {
    const screen = await addScreen("America/New_York");
    const { row } = await offered({ screenId: screen.id });

    const answer = await checkIn(row, report({ screenId: screen.id }), newYork(time));

    expect(answer.release).toEqual(offers ? due : null);
  });

  it("offers it at any hour when it is to install now", async () => {
    const screen = await addScreen();
    const { row } = await offered({ screenId: screen.id, installNow: true });
    expect((await checkIn(row, report(), noon)).release).toEqual(due);
  });

  it.each([
    ["a moment short of 15 minutes", 15 * MINUTE - 1, true],
    ["15 minutes", 15 * MINUTE, false],
  ])("installs now for %s after the order", async (_label, age, offers) => {
    const screen = await addScreen();
    const releaseOrderedAt = new Date(noon.getTime() - age);
    const { row } = await offered({ screenId: screen.id, installNow: true, releaseOrderedAt });

    expect((await checkIn(row, report(), noon)).release).toEqual(offers ? due : null);
  });

  it("leaves an order to install now that was not collected for the night", async () => {
    const screen = await addScreen();
    const releaseOrderedAt = new Date(noon.getTime() - 3 * 24 * 60 * MINUTE);
    const { row } = await offered({ screenId: screen.id, installNow: true, releaseOrderedAt });

    expect((await checkIn(row, report(), noon)).release).toBeNull();
    expect((await checkIn(row, report(), newYork("02:30"))).release).toEqual(due);
  });

  it("offers it to an unassigned Pi however old the order is", async () => {
    const releaseOrderedAt = new Date("2026-12-01T00:00:00.000Z");
    const { row } = await offered({ installNow: true, releaseOrderedAt });

    expect((await checkIn(row, report(), noon)).release).toEqual(due);
  });

  it.each(["UTC", "Not/AZone", "Etc/UTC", "GMT"])("waits for install now on a location on %s", async (zone) => {
    const screen = await addScreen(zone);
    const { row } = await offered({ screenId: screen.id });
    const night = new Date("2026-12-30T02:30:00.000Z");

    expect((await checkIn(row, report(), night)).release).toBeNull();

    await prisma.device.update({
      where: { id: row.id },
      data: { installNow: true, releaseOrderedAt: night },
    });
    expect((await checkIn(row, report(), night)).release).toEqual(due);
  });

  it.each([
    ["already runs it", { playerVersion: VERSION }],
    ["rolled it back", { failedVersion: VERSION }],
  ])("never offers it to a Pi that %s", async (_label, said) => {
    const { row } = await offered({ installNow: true });
    expect((await checkIn(row, report(said), noon)).release).toBeNull();
  });

  it("offers it to a Pi that rolled back another one", async () => {
    const { row } = await offered();
    expect((await checkIn(row, report({ failedVersion: "20261201.0000" }), noon)).release).toEqual(
      due,
    );
  });

  it("offers nothing to a Pi that was sent no release", async () => {
    const row = await addDevice();
    expect((await checkIn(row, report(), noon)).release).toBeNull();
  });
});

/** The device is read when its key is matched, and can change before it is acted on. */
describe("checkIn with a device that has changed since it was read", () => {
  const tokenHash = async (id: string) =>
    (await prisma.screen.findUniqueOrThrow({ where: { id } })).deviceTokenHash;

  it("leaves the token of a player paired with the screen's code", async () => {
    const screen = await addScreen();
    const pairingCode = generatePairingCode();
    await prisma.screen.update({ where: { id: screen.id }, data: { pairingCode } });
    const stale = await addDevice({ screenId: screen.id });
    const res = await pair(
      new NextRequest("http://x/api/player/pair", {
        method: "POST",
        body: JSON.stringify({ pairingCode }),
      }),
    );
    const { deviceToken } = (await res.json()) as { deviceToken: string };

    expect((await checkIn(stale, report(), new Date())).screen).toEqual({ kind: "none" });
    expect(await syncStatus(deviceToken)).toBe(200);
    expect((await device()).screenId).toBeNull();
  });

  it.each([
    ["was retired", { retiredAt: new Date() }],
    ["was given another key", { keyHash: hashDeviceToken("a-newer-key") }],
  ])("refuses a device that %s, and changes nothing", async (_label, change) => {
    const screen = await addScreen();
    const stale = await addDevice({ screenId: screen.id, command: "reboot", commandAt: new Date() });
    await prisma.device.update({ where: { id: stale.id }, data: change });

    await expect(checkIn(stale, report(), new Date())).rejects.toThrow(UnauthorizedError);
    expect(await tokenHash(screen.id)).toBeNull();
    expect(await device()).toMatchObject({ lastSeenAt: null, report: null, command: "reboot" });
  });

  it("acts on the screen and command the device has now", async () => {
    const before = await addScreen();
    const after = await addScreen();
    const stale = await addDevice({ screenId: before.id });
    await prisma.device.update({
      where: { id: stale.id },
      data: { screenId: after.id, command: "reboot", commandAt: new Date() },
    });

    const answer = await checkIn(stale, report(), new Date());
    expect(answer.screen).toMatchObject({ kind: "use", screenId: after.id });
    expect(answer.command).toBe("reboot");
    expect(await tokenHash(before.id)).toBeNull();
  });
});

describe("a Pi left on a removed screen", () => {
  it("is not given the screen", async () => {
    const screen = await addScreen();
    await prisma.screen.update({ where: { id: screen.id }, data: { archivedAt: new Date() } });
    await addDevice({ screenId: screen.id });

    expect((await reply()).screen.kind).not.toBe("use");
    const after = await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } });
    expect(after.deviceTokenHash).toBeNull();
  });
});
