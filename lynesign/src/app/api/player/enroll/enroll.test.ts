/** A Pi exchanges a one-time license code for a key of its own. */

import { NextRequest } from "next/server";
import { describe, it, expect, beforeEach } from "vitest";

import { POST } from "@/app/api/player/enroll/route";
import { prisma } from "@/lib/db/root";
import { generateLicenseCode, hashDeviceToken, newDeviceToken } from "@/lib/pairing";
import { makeOrg } from "@/test/helpers/orgs";
import { longBody } from "@/test/helpers/long-body";

function enrol(body: unknown) {
  return POST(
    new NextRequest("http://x/api/player/enroll", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function makeCode(data: { screenId?: string; cancelledAt?: Date } = {}) {
  const code = generateLicenseCode();
  const row = await prisma.licenseCode.create({
    data: {
      codeHash: hashDeviceToken(code),
      hint: code.slice(-4),
      createdByUserId: "admin-1",
      ...data,
    },
  });
  return { code, id: row.id };
}

async function makeScreen() {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby", timeZone: "America/New_York" },
  });
  const token = newDeviceToken();
  const screen = await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      name: "Front",
      deviceTokenHash: token.hash,
    },
  });
  return { id: screen.id, token: token.raw };
}

const bySerial = (serial = "10000000abcdef01") =>
  prisma.device.findUniqueOrThrow({ where: { serial } });

/** Enrols and answers the key, failing the test if refused. */
async function enrolled(body: { code: string; serial?: string; screenToken?: string | null }) {
  const res = await enrol({ serial: "10000000abcdef01", ...body });
  expect(res.status).toBe(200);
  const { deviceKey } = (await res.json()) as { deviceKey: string };
  return deviceKey;
}

beforeEach(async () => {
  await prisma.licenseCode.deleteMany();
  await prisma.device.deleteMany();
});

describe("POST /api/player/enroll", () => {
  it("makes a device and stores the key's hash, not the key", async () => {
    const { code, id } = await makeCode();
    const key = await enrolled({ code });

    const device = await bySerial();
    expect(device).toMatchObject({ keyHash: hashDeviceToken(key), screenId: null, retiredAt: null });
    expect(JSON.stringify(device)).not.toContain(key);
    const used = await prisma.licenseCode.findUniqueOrThrow({ where: { id } });
    expect(used.usedAt).toBeInstanceOf(Date);
    expect(used.deviceId).toBe(device.id);
    expect(
      await prisma.auditLog.findMany({ where: { targetType: "Device", targetId: device.id } }),
    ).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "SYSTEM",
        actorId: device.id,
        action: "device.enrol",
        metadata: { serial: device.serial, licenseCodeId: id, screenId: null },
      }),
    ]);
  });

  it("stops reading a body past 8 KB, with or without a declared length", async () => {
    const { body, kilobytesRead } = longBody();
    const init = { method: "POST", body, duplex: "half" as const };

    const res = await POST(new NextRequest("http://x/api/player/enroll", init));

    expect(res.status).toBe(422);
    expect(kilobytesRead()).toBeLessThan(16);
    const { code } = await makeCode();
    const padded = { code, serial: "10000000abcdef01", padding: "a".repeat(8 * 1024) };
    expect((await enrol(padded)).status).toBe(422);
    expect(await prisma.device.count()).toBe(0);
  });

  it("reads a code typed in lower case with dashes", async () => {
    const { code } = await makeCode();
    const typed = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();
    await enrolled({ code: typed });
  });

  it("answers 404 for a code used before", async () => {
    const { code } = await makeCode();
    const key = await enrolled({ code });
    const again = await enrol({ code, serial: "10000000abcdef01" });
    expect(again.status).toBe(404);
    expect((await again.json()).detail).toBe("That license code was not recognized.");
    expect((await bySerial()).keyHash).toBe(hashDeviceToken(key));
  });

  it("lets only one of two Pis use a code at once", async () => {
    const { code } = await makeCode();
    const results = await Promise.all(["pi-a", "pi-b"].map((serial) => enrol({ code, serial })));
    expect(results.map((res) => res.status).sort()).toEqual([200, 404]);
    expect(await prisma.device.count()).toBe(1);
  });

  it("answers 404 for a cancelled code", async () => {
    const { code } = await makeCode({ cancelledAt: new Date() });
    expect((await enrol({ code, serial: "pi-1" })).status).toBe(404);
    expect(await prisma.device.count()).toBe(0);
  });

  it("answers 404 for an unknown code", async () => {
    expect((await enrol({ code: generateLicenseCode(), serial: "pi-1" })).status).toBe(404);
    expect(await prisma.device.count()).toBe(0);
  });

  it("links the device to the screen the code was made for", async () => {
    const screen = await makeScreen();
    const { code } = await makeCode({ screenId: screen.id });
    await enrolled({ code });
    expect((await bySerial()).screenId).toBe(screen.id);
  });

  it("links the device to the screen it is paired with, not the code's", async () => {
    const paired = await makeScreen();
    const other = await makeScreen();
    const { code } = await makeCode({ screenId: other.id });
    await enrolled({ code, screenToken: paired.token });
    expect((await bySerial()).screenId).toBe(paired.id);
  });

  it("falls back to the code's screen when the screen token is out of date", async () => {
    const screen = await makeScreen();
    const { code } = await makeCode({ screenId: screen.id });
    await enrolled({ code, screenToken: "no-longer-valid" });
    expect((await bySerial()).screenId).toBe(screen.id);
  });

  it("keeps a known serial's row, notes, tag and screen, with a new key", async () => {
    const screen = await makeScreen();
    const before = await prisma.device.create({
      data: {
        serial: "10000000abcdef01",
        tag: "LS-001",
        notes: "Bench unit",
        keyHash: hashDeviceToken("old-key"),
        screenId: screen.id,
      },
    });
    const { code } = await makeCode();
    const key = await enrolled({ code });

    expect(await bySerial()).toMatchObject({
      id: before.id,
      tag: "LS-001",
      notes: "Bench unit",
      screenId: screen.id,
      keyHash: hashDeviceToken(key),
    });
    expect(await prisma.device.count()).toBe(1);
  });

  it("drops what was waiting for a known serial", async () => {
    await prisma.device.create({
      data: {
        serial: "10000000abcdef01",
        command: "reboot",
        commandAt: new Date(),
        releaseId: "release-1",
        releaseFromVersion: "1.0.0",
        releaseOrderedAt: new Date(),
        installNow: true,
      },
    });
    const { code } = await makeCode();
    await enrolled({ code });
    expect(await bySerial()).toMatchObject({
      command: null,
      commandAt: null,
      releaseId: null,
      releaseFromVersion: null,
      releaseOrderedAt: null,
      installNow: false,
    });
  });

  it("revives a retired device", async () => {
    await prisma.device.create({
      data: { serial: "10000000abcdef01", tag: "LS-001", retiredAt: new Date() },
    });
    const { code } = await makeCode();
    const key = await enrolled({ code });
    expect(await bySerial()).toMatchObject({
      tag: "LS-001",
      retiredAt: null,
      keyHash: hashDeviceToken(key),
    });
  });

  it("moves a screen another device holds to the new one, and records which", async () => {
    const screen = await makeScreen();
    const old = await prisma.device.create({ data: { serial: "old-pi", screenId: screen.id } });
    const { code } = await makeCode({ screenId: screen.id });
    await enrolled({ code });
    expect((await bySerial("old-pi")).screenId).toBeNull();
    const device = await bySerial();
    expect(device.screenId).toBe(screen.id);
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { action: "device.enrol", targetId: device.id },
    });
    expect(entry.metadata).toMatchObject({ screenId: screen.id, previousDeviceId: old.id });
  });

  it("leaves the device unassigned when its screen is deleted", async () => {
    const screen = await makeScreen();
    const { code } = await makeCode({ screenId: screen.id });
    await enrolled({ code });
    await prisma.screen.delete({ where: { id: screen.id } });
    expect((await bySerial()).screenId).toBeNull();
  });

  it.each([
    ["no body", "not json"],
    ["a list", []],
    ["no code", { serial: "pi-1" }],
    ["an empty code", { code: "  ", serial: "pi-1" }],
    ["no serial", { code: "ABCDEFGHJKLM" }],
    ["an empty serial", { code: "ABCDEFGHJKLM", serial: "" }],
    ["a serial with a space", { code: "ABCDEFGHJKLM", serial: "pi 1" }],
    ["a serial of 65", { code: "ABCDEFGHJKLM", serial: "a".repeat(65) }],
    ["a number as the screen token", { code: "ABCDEFGHJKLM", serial: "pi-1", screenToken: 7 }],
  ])("answers 422 for %s", async (_label, body) => {
    const res = await enrol(body);
    expect(res.status).toBe(422);
    expect((await res.json()).type).toBe("validation_error");
    expect(await prisma.device.count()).toBe(0);
  });
});

describe("POST /api/player/enroll attempt limit", () => {
  const from = (address: string, code: string) =>
    POST(
      new NextRequest("http://x/api/player/enroll", {
        method: "POST",
        headers: { "x-forwarded-for": address },
        body: JSON.stringify({ code, serial: "10000000abcdef01" }),
      }),
    );

  it("refuses an address after ten wrong codes, even with a right one", async () => {
    const { code } = await makeCode();
    for (let i = 0; i < 10; i += 1) {
      expect((await from("203.0.113.40", "WRONGCODE234")).status).toBe(404);
    }

    expect((await from("203.0.113.40", code)).status).toBe(429);
    expect((await from("203.0.113.41", code)).status).toBe(200);
  });
});
