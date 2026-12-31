/**
 * Releases: only an Owner publishes or offers one, only a file LyneSign signed is
 * accepted, and every input is hostile. Storage is the real one, so the tests
 * remove only the objects they made.
 */

import { createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { prisma } from "@/lib/db/root";
import { checkIn } from "@/lib/devices/checkin";
import type { DeviceReport } from "@/lib/devices/types";
import { listReleases, offerRelease, publishRelease, startReleaseUpload } from "@/lib/platform/releases";
import { packRelease } from "@/lib/releases/format";
import { storage } from "@/lib/storage";

const ACTOR = "admin-releases";
const MB = 1024 * 1024;

let signedIn = true;
let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "admin-releases", email: "admin@x.test", platformRole } } : null,
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const keys = () =>
  generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

const { publicKey, privateKey } = keys();

const release = (version = "20261230.1200", key = privateKey) =>
  packRelease(
    version,
    ["agent.mjs", "kiosk.sh", "splash.png", "page/index.html"].map((path) => ({
      path,
      mode: 0o644,
      data: Buffer.from(version),
    })),
    key,
  );

const made: string[] = [];

/** Sends `bytes` the way the page does, and answers the key to publish. */
async function upload(bytes: Buffer): Promise<string> {
  const started = await startReleaseUpload(bytes.length);
  if ("error" in started) throw new Error(started.error);
  made.push(started.key);
  const res = await fetch(started.upload.url, {
    method: "PUT",
    headers: started.upload.headers,
    body: new Uint8Array(bytes),
  });
  expect(res.ok).toBe(true);
  return started.key;
}

const stored = async (key: string) => (await storage.headObject(key)) !== null;

async function bytesAt(key: string) {
  const chunks: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(key)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const entries = () =>
  prisma.auditLog.findMany({
    where: { actorId: ACTOR },
    orderBy: [{ createdAt: "asc" }, { targetId: "asc" }],
  });

beforeEach(async () => {
  signedIn = true;
  platformRole = "OWNER";
  vi.stubEnv("LYNESIGN_RELEASE_PUBLIC_KEY", publicKey);
  await prisma.release.deleteMany();
  await prisma.device.deleteMany();
  await prisma.auditLog.deleteMany({ where: { actorId: ACTOR } });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const published = await prisma.release.findMany({ select: { storageKey: true } });
  for (const key of [...made.splice(0), ...published.map((r) => r.storageKey)]) {
    await storage.deleteObject(key);
  }
});

describe("publishRelease", () => {
  it("keeps a signed release, under a key no upload URL reaches, and records it", async () => {
    const bytes = release();
    const key = await upload(bytes);

    expect(await publishRelease(key)).toEqual({ version: "20261230.1200" });

    const row = await prisma.release.findUniqueOrThrow({ where: { version: "20261230.1200" } });
    expect(row.sizeBytes).toBe(bytes.length);
    expect(row.storageKey).toMatch(/^platform\/releases\/[0-9a-f]{32}\.lsrelease$/);
    expect(await bytesAt(row.storageKey)).toEqual(bytes);
    expect(await stored(key)).toBe(false);
    expect(await entries()).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "USER",
        action: "release.publish",
        targetType: "Release",
        targetId: row.id,
        metadata: { version: "20261230.1200", sizeBytes: bytes.length },
      }),
    ]);
  });

  it.each([
    ["is not a release", Buffer.from("not a release at all, however long it is made to be, ".repeat(3))],
    ["another key signed", release("20261230.1200", keys().privateKey)],
    ["is over 20 MB", randomBytes(20 * MB + 1)],
  ])("refuses a file that %s and deletes its upload", async (_label, bytes) => {
    const key = `platform/release-uploads/${randomBytes(16).toString("hex")}`;
    made.push(key);
    await storage.putObject(key, bytes, "application/octet-stream");

    expect(await publishRelease(key)).toEqual({ error: expect.any(String) });

    expect(await stored(key)).toBe(false);
    expect(await prisma.release.count()).toBe(0);
    expect(await entries()).toEqual([]);
  });

  it("refuses a version already published, and leaves that release whole", async () => {
    const first = release();
    await publishRelease(await upload(first));
    const again = await upload(release());

    expect(await publishRelease(again)).toEqual({
      error: "Release 20261230.1200 is already published.",
    });

    expect(await stored(again)).toBe(false);
    const rows = await prisma.release.findMany();
    expect(rows).toHaveLength(1);
    expect(await bytesAt(rows[0].storageKey)).toEqual(first);
  });

  it("publishes one upload once, even asked twice at once", async () => {
    const key = await upload(release());

    const answers = await Promise.all([publishRelease(key), publishRelease(key)]);

    expect(answers.filter((answer) => "version" in answer)).toHaveLength(1);
    const rows = await prisma.release.findMany();
    expect(rows).toHaveLength(1);
    expect(await stored(rows[0].storageKey)).toBe(true);
  });

  it("touches nothing that is not a release upload", async () => {
    const other = `platform/release-test-${randomBytes(8).toString("hex")}`;
    made.push(other);
    await storage.putObject(other, Buffer.from("keep me"), "text/plain");
    await publishRelease(await upload(release()));
    const [{ storageKey }] = await prisma.release.findMany();

    for (const key of [other, storageKey, undefined, { not: "" }, ""]) {
      expect(await publishRelease(key as string)).toEqual({ error: expect.any(String) });
    }

    expect(await stored(other)).toBe(true);
    expect(await stored(storageKey)).toBe(true);
  });

  it("says so when nothing was uploaded", async () => {
    const started = await startReleaseUpload(10);
    if ("error" in started) throw new Error(started.error);
    expect(await publishRelease(started.key)).toEqual({ error: "The upload is not there. Try again." });
  });

  it("checks against the committed key when none is set", async () => {
    vi.unstubAllEnvs();
    const committed = createPublicKey(readFileSync("player/release-key.pub", "utf8"));
    expect(committed.asymmetricKeyType).toBe("ed25519");

    const key = await upload(release());

    expect(await publishRelease(key)).toEqual({ error: "That file is not signed by LyneSign." });
  });
});

describe("startReleaseUpload", () => {
  it.each([0, -1, 1.5, Number.NaN, 20 * MB + 1, "10", undefined])(
    "refuses a size of %s",
    async (size) => {
      expect(await startReleaseUpload(size as number)).toEqual({
        error: "A release file is 20 MB at most.",
      });
    },
  );
});

const addRelease = (version = "20261230.1200") =>
  prisma.release.create({
    data: {
      version,
      storageKey: `platform/releases/${randomBytes(16).toString("hex")}.lsrelease`,
      sizeBytes: 100,
    },
  });

let serials = 0;
function pi(data: { retiredAt?: Date; releaseId?: string; installNow?: boolean } = {}) {
  serials += 1;
  return prisma.device.create({ data: { serial: `rel-pi-${serials}-${Date.now()}`, ...data } });
}

const reload = (id: string) =>
  prisma.device.findUniqueOrThrow({
    where: { id },
    select: { releaseId: true, installNow: true },
  });

describe("offerRelease", () => {
  it("offers to every Pi in service, skipping retired ones, and records each", async () => {
    const { id } = await addRelease();
    const [a, b, gone] = [await pi(), await pi(), await pi({ retiredAt: new Date() })];

    expect(await offerRelease(id, "all", false)).toEqual({ count: 2 });

    expect(await reload(a.id)).toEqual({ releaseId: id, installNow: false });
    expect(await reload(b.id)).toEqual({ releaseId: id, installNow: false });
    expect(await reload(gone.id)).toEqual({ releaseId: null, installNow: false });
    expect(await entries()).toEqual(
      [a.id, b.id].sort().map((targetId) =>
        expect.objectContaining({
          organizationId: null,
          actorType: "USER",
          action: "device.release",
          targetType: "Device",
          targetId,
          metadata: expect.objectContaining({ version: "20261230.1200", installNow: false }),
        }),
      ),
    );
  });

  it("offers to the chosen Pis only, to install now, and replaces an earlier offer", async () => {
    const old = await addRelease("20261201.0000");
    const { id } = await addRelease();
    const chosen = await pi({ releaseId: old.id });
    const other = await pi({ releaseId: old.id, installNow: true });
    const gone = await pi({ retiredAt: new Date() });

    const before = Date.now();
    expect(await offerRelease(id, [chosen.id, gone.id, "missing"], true)).toEqual({ count: 1 });

    const { releaseOrderedAt } = await prisma.device.findUniqueOrThrow({
      where: { id: chosen.id },
    });
    expect(releaseOrderedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(releaseOrderedAt!.getTime()).toBeLessThanOrEqual(Date.now());

    expect(await reload(chosen.id)).toEqual({ releaseId: id, installNow: true });
    expect(await reload(other.id)).toEqual({ releaseId: old.id, installNow: true });
    expect(await reload(gone.id)).toEqual({ releaseId: null, installNow: false });
  });

  it("refuses a release that is not there", async () => {
    await pi();
    for (const id of ["missing", undefined, { not: "" }]) {
      expect(await offerRelease(id as string, "all", false)).toEqual({
        error: "That release no longer exists.",
      });
    }
    expect(await entries()).toEqual([]);
  });

  it.each([
    ["no Pi", []],
    ["something that is no list", "some"],
    ["a filter for an id", [{ not: "" }]],
    ["nothing", undefined],
    ["a filter", { not: "" }],
  ])("changes nothing when sent to %s", async (_label, to) => {
    const { id } = await addRelease();
    const device = await pi();

    expect(await offerRelease(id, to as unknown as string[], false)).toEqual({ error: "Choose a Pi." });

    expect((await reload(device.id)).releaseId).toBeNull();
  });

  it("says when none of the Pis chosen is in service", async () => {
    const { id } = await addRelease();
    const gone = await pi({ retiredAt: new Date() });

    expect(await offerRelease(id, [gone.id], false)).toEqual({
      error: "No Pi in service was chosen.",
    });
    expect(await entries()).toEqual([]);
  });

  it("takes only true for install now", async () => {
    const { id } = await addRelease();
    const device = await pi();

    await offerRelease(id, [device.id], "yes" as unknown as boolean);

    expect((await reload(device.id)).installNow).toBe(false);
  });
});

describe("a release sent is a one-time order", () => {
  const SENT = "20261230.1200";
  const BEFORE = "20261101.0000";
  const BY_HAND = "20270101.0000";

  const report = (playerVersion: string, more: Partial<DeviceReport> = {}): DeviceReport => ({
    serial: "pi",
    model: "Raspberry Pi 4 Model B",
    osVersion: "Raspberry Pi OS 13",
    playerVersion,
    uptimeSeconds: 60,
    temperatureC: null,
    throttled: null,
    freeBytes: null,
    network: { type: "ethernet", ip: null },
    tv: null,
    screenId: null,
    failedVersion: null,
    ...more,
  });

  /** A Pi with no screen, so a release is due at any hour, that last reported `version`. */
  const running = (version: string | null) =>
    prisma.device.create({
      data: {
        serial: `order-${randomBytes(8).toString("hex")}`,
        keyHash: randomBytes(16).toString("hex"),
        ...(version && { report: report(version) }),
      },
    });

  /** The Pi checks in, and the version it is told to install is answered. */
  async function says(id: string, version: string, more: Partial<DeviceReport> = {}) {
    const device = await prisma.device.findUniqueOrThrow({ where: { id } });
    const reply = await checkIn(device, report(version, more), new Date());
    return reply.release?.version ?? null;
  }

  const order = (id: string) =>
    prisma.device.findUniqueOrThrow({
      where: { id },
      select: {
        releaseId: true,
        releaseFromVersion: true,
        releaseOrderedAt: true,
        installNow: true,
      },
    });

  const OVER = {
    releaseId: null,
    releaseFromVersion: null,
    releaseOrderedAt: null,
    installNow: false,
  };

  it("is for the version each Pi last reported", async () => {
    const { id } = await addRelease(SENT);
    const [a, b, silent] = [await running(BEFORE), await running(BY_HAND), await running(null)];

    await offerRelease(id, "all", false);

    expect((await order(a.id)).releaseFromVersion).toBe(BEFORE);
    expect((await order(b.id)).releaseFromVersion).toBe(BY_HAND);
    expect((await order(silent.id)).releaseFromVersion).toBeNull();
  });

  it("is over once installed, so a change by hand afterwards is not undone", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(BEFORE);
    await offerRelease(id, [device.id], true);
    expect(await says(device.id, BEFORE)).toBe(SENT);
    expect(await says(device.id, BEFORE)).toBe(SENT);

    expect(await says(device.id, SENT)).toBeNull();

    expect(await order(device.id)).toEqual(OVER);
    expect(await says(device.id, BY_HAND)).toBeNull();
    expect(await says(device.id, BEFORE)).toBeNull();
  });

  it.each([false, true])(
    "is over for a Pi changed by hand while it was offline, install now %s",
    async (now) => {
      const { id } = await addRelease(SENT);
      const device = await running(BEFORE);
      await offerRelease(id, [device.id], now);

      expect(await says(device.id, BY_HAND)).toBeNull();

      expect(await order(device.id)).toEqual(OVER);
    },
  );

  it("can be an older release than the Pi runs", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(BY_HAND);
    await offerRelease(id, [device.id], false);

    expect(await says(device.id, BY_HAND)).toBe(SENT);
    expect(await says(device.id, BY_HAND)).toBe(SENT);
  });

  it("takes its version from the first report of a Pi that had made none", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(null);
    await offerRelease(id, [device.id], false);

    expect(await says(device.id, BEFORE)).toBe(SENT);

    expect((await order(device.id)).releaseFromVersion).toBe(BEFORE);
    expect(await says(device.id, BY_HAND)).toBeNull();
    expect(await order(device.id)).toEqual(OVER);
  });

  it("is not offered to a Pi that could not start it", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(BEFORE);
    await offerRelease(id, [device.id], true);

    expect(await says(device.id, BEFORE, { failedVersion: SENT })).toBeNull();
  });

  it("is not offered again after a trial that checked in and was rolled back", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(BEFORE);
    await offerRelease(id, [device.id], true);
    expect(await says(device.id, SENT)).toBeNull();

    expect(await says(device.id, BEFORE, { failedVersion: SENT })).toBeNull();
    expect(await says(device.id, BEFORE)).toBeNull();
  });

  it("starts afresh when a release is sent again", async () => {
    const { id } = await addRelease(SENT);
    const device = await running(BEFORE);
    await offerRelease(id, [device.id], false);
    await says(device.id, BY_HAND);

    await offerRelease(id, [device.id], false);

    expect(await says(device.id, BY_HAND)).toBe(SENT);
  });
});

describe("who may do what", () => {
  it.each(["MANAGER", "SUPPORT", null] as const)("does not let %s publish or offer", async (role) => {
    const { id } = await addRelease();
    const device = await pi();
    platformRole = role;

    await expect(startReleaseUpload(10)).rejects.toThrow("NOT_FOUND");
    await expect(publishRelease("platform/release-uploads/" + "a".repeat(32))).rejects.toThrow(
      "NOT_FOUND",
    );
    await expect(offerRelease(id, "all", true)).rejects.toThrow("NOT_FOUND");

    expect((await reload(device.id)).releaseId).toBeNull();
  });

  it("lets the whole team list, newest first", async () => {
    await addRelease("20261201.0000");
    await addRelease("20261230.1200");
    platformRole = "SUPPORT";

    expect((await listReleases()).map((r) => r.version)).toEqual(["20261230.1200", "20261201.0000"]);
  });

  it("lists nothing for a customer or someone signed out", async () => {
    platformRole = null;
    await expect(listReleases()).rejects.toThrow("NOT_FOUND");
    signedIn = false;
    await expect(listReleases()).rejects.toThrow("REDIRECT:/login");
    await expect(offerRelease("x", "all", false)).rejects.toThrow("REDIRECT:/login");
  });
});
