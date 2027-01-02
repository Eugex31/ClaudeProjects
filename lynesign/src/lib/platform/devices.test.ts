/**
 * License codes, the screen a Pi is given and the team's inventory: everyone on
 * the team reads it, only an Owner or a Manager changes it, a new screen stays
 * within the customer's plan, and every input is hostile.
 */

import type { PlatformRole, Prisma } from "@prisma/client";
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

import { prisma } from "@/lib/db/root";
import type { DeviceReport } from "@/lib/devices/types";
import { hashDeviceToken, normalizeCode } from "@/lib/pairing";
import {
  assignDevice,
  cancelLicenseCode,
  createLicenseCode,
  deviceDetail,
  deviceFromKey,
  enrolDevice,
  listDevices,
  listLicenseCodes,
  listTargets,
  retireDevice,
  saveDeviceDetails,
  saveDeviceHours,
  screenFor,
  sendCommand,
  unassignDevice,
} from "@/lib/platform/devices";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

let signedIn = true;
let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "admin-1", email: "admin@x.test", platformRole } } : null,
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const UTC_MESSAGE = "Edit the location first, to give it a ZIP code or time zone.";

/** A customer with one location. With no subscription it is on the trial plan. */
async function customer(timeZone = "America/New_York") {
  const { org } = await makeOrg();
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "Lobby", timeZone },
  });
  return { org, location };
}

function screen(at: { org: { id: string }; location: { id: string } }, name = "Front") {
  return prisma.screen.create({
    data: { organizationId: at.org.id, locationId: at.location.id, name },
  });
}

const entries = () =>
  prisma.auditLog.findMany({
    where: { actorId: "admin-1" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

beforeAll(seedPlans);

beforeEach(async () => {
  signedIn = true;
  platformRole = "OWNER";
  await prisma.licenseCode.deleteMany();
  await prisma.tv.deleteMany();
  await prisma.device.deleteMany();
  await prisma.auditLog.deleteMany({ where: { actorId: "admin-1" } });
});

const guarded: [string, () => Promise<unknown>][] = [
  ["screenFor", () => screenFor({ screenId: "s1" })],
  ["createLicenseCode", () => createLicenseCode(null)],
  ["cancelLicenseCode", () => cancelLicenseCode("c1")],
  ["listLicenseCodes", () => listLicenseCodes()],
  ["listTargets", () => listTargets()],
  ["assignDevice", () => assignDevice("d1", { screenId: "s1" })],
  ["unassignDevice", () => unassignDevice("d1")],
  ["sendCommand", () => sendCommand("d1", "reboot")],
  ["retireDevice", () => retireDevice("d1")],
  ["saveDeviceDetails", () => saveDeviceDetails("d1", { tag: "A", notes: "" })],
  ["saveDeviceHours", () => saveDeviceHours("d1", "s1", "")],
];

const reads: [string, () => Promise<unknown>][] = [
  ["listDevices", () => listDevices()],
  ["deviceDetail", () => deviceDetail("d1")],
];

describe("who may manage devices", () => {
  it.each(guarded)("%s refuses Support", async (_name, call) => {
    platformRole = "SUPPORT";
    await expect(call()).rejects.toThrow("NOT_FOUND");
    expect(await prisma.licenseCode.count()).toBe(0);
  });

  it.each(guarded)("%s refuses a customer", async (_name, call) => {
    platformRole = null;
    await expect(call()).rejects.toThrow("NOT_FOUND");
  });

  it.each(guarded)("%s refuses someone signed out", async (_name, call) => {
    signedIn = false;
    await expect(call()).rejects.toThrow("REDIRECT:/login");
  });

  it.each(reads)("%s answers Support", async (_name, call) => {
    platformRole = "SUPPORT";
    await expect(call()).resolves.toBeDefined();
  });

  it.each(reads)("%s refuses a customer", async (_name, call) => {
    platformRole = null;
    await expect(call()).rejects.toThrow("NOT_FOUND");
  });

  it.each(reads)("%s refuses someone signed out", async (_name, call) => {
    signedIn = false;
    await expect(call()).rejects.toThrow("REDIRECT:/login");
  });

  it("lets a Manager make a code", async () => {
    platformRole = "MANAGER";
    expect(await createLicenseCode(null)).toHaveProperty("code");
  });
});

describe("screenFor", () => {
  it("answers an existing screen", async () => {
    const at = await customer();
    const existing = await screen(at);
    expect(await screenFor({ screenId: existing.id })).toEqual({ screenId: existing.id });
    expect(await entries()).toHaveLength(0);
  });

  it("creates a new screen for the customer, with no pairing code, and records it", async () => {
    const at = await customer();
    const result = await screenFor({ locationId: at.location.id, name: "  Window  " });
    if (!("screenId" in result)) throw new Error(result.error);

    expect(await prisma.screen.findUniqueOrThrow({ where: { id: result.screenId } })).toMatchObject({
      organizationId: at.org.id,
      locationId: at.location.id,
      name: "Window",
      status: "UNPAIRED",
      pairingCode: null,
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "USER",
        action: "device.screen.create",
        targetType: "Screen",
        targetId: result.screenId,
        metadata: { organizationId: at.org.id, locationId: at.location.id, name: "Window" },
      }),
    ]);
  });

  it("returns the plan limit's message when the customer's screens are full", async () => {
    const at = await customer();
    for (const name of ["One", "Two", "Three"]) await screen(at, name);
    expect(await screenFor({ locationId: at.location.id, name: "Four" })).toEqual({
      error: "Your plan allows 3 screens. Upgrade to add more.",
    });
    expect(await prisma.screen.count({ where: { organizationId: at.org.id } })).toBe(3);
  });

  it("refuses a location on UTC for a new screen", async () => {
    const at = await customer("UTC");
    expect(await screenFor({ locationId: at.location.id, name: "New" })).toEqual({
      error: UTC_MESSAGE,
    });
    expect(await prisma.screen.count({ where: { organizationId: at.org.id } })).toBe(0);
  });

  it("refuses a location on UTC for an existing screen", async () => {
    const existing = await screen(await customer("UTC"));
    expect(await screenFor({ screenId: existing.id })).toEqual({ error: UTC_MESSAGE });
  });

  it.each(["Eastern", "utc", "Etc/UTC", "GMT", "Not/AZone"])(
    "refuses a location on %s, for a new screen and an existing one",
    async (zone) => {
      const at = await customer(zone);
      const existing = await screen(at);

      expect(await screenFor({ locationId: at.location.id, name: "New" })).toEqual({
        error: UTC_MESSAGE,
      });
      expect(await screenFor({ screenId: existing.id })).toEqual({ error: UTC_MESSAGE });
      expect(await prisma.screen.count({ where: { organizationId: at.org.id } })).toBe(1);
    },
  );

  it("takes a zone written another way", async () => {
    const existing = await screen(await customer("america/new_york"));
    expect(await screenFor({ screenId: existing.id })).toEqual({ screenId: existing.id });
  });

  it("asks for a name", async () => {
    const at = await customer();
    expect(await screenFor({ locationId: at.location.id, name: "  " })).toEqual({
      error: "Enter a screen name.",
    });
  });

  it("says when the screen or the location is gone", async () => {
    expect(await screenFor({ screenId: "missing" })).toEqual({
      error: "That screen no longer exists.",
    });
    expect(await screenFor({ locationId: "missing", name: "New" })).toEqual({
      error: "That location no longer exists.",
    });
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a string", "s1"],
    ["an empty object", {}],
    ["a filter as the screen id", { screenId: { not: "" } }],
    ["a filter as the location id", { locationId: { not: "" }, name: "New" }],
    ["a number as the name", { locationId: "l1", name: 7 }],
  ])("refuses %s", async (_label, target) => {
    await screen(await customer());
    expect(await screenFor(target as never)).toHaveProperty("error");
  });
});

describe("license codes", () => {
  it("shows a code once and stores only its hash", async () => {
    const result = await createLicenseCode(null);
    if (!("code" in result)) throw new Error(result.error);
    expect(result.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const stored = await prisma.licenseCode.findMany();
    expect(stored).toEqual([
      expect.objectContaining({
        codeHash: hashDeviceToken(normalizeCode(result.code)),
        hint: result.code.slice(-4),
        screenId: null,
        createdByUserId: "admin-1",
        usedAt: null,
        cancelledAt: null,
        deviceId: null,
      }),
    ]);
    expect(JSON.stringify(stored)).not.toContain(normalizeCode(result.code));
    expect(await entries()).toEqual([
      expect.objectContaining({
        organizationId: null,
        action: "licenseCode.create",
        targetType: "LicenseCode",
        targetId: stored[0].id,
        metadata: { hint: stored[0].hint, screenId: null },
      }),
    ]);
  });

  it("remembers the screen it was made for", async () => {
    const existing = await screen(await customer());
    await createLicenseCode({ screenId: existing.id });
    expect((await prisma.licenseCode.findFirstOrThrow()).screenId).toBe(existing.id);
  });

  it("creates the screen for a new target", async () => {
    const at = await customer();
    expect(await createLicenseCode({ locationId: at.location.id, name: "Window" })).toHaveProperty(
      "code",
    );
    const created = await prisma.screen.findFirstOrThrow({ where: { organizationId: at.org.id } });
    expect((await prisma.licenseCode.findFirstOrThrow()).screenId).toBe(created.id);
  });

  it("makes no code when the plan is full or the time zone is not set", async () => {
    const full = await customer();
    for (const name of ["One", "Two", "Three"]) await screen(full, name);
    expect(await createLicenseCode({ locationId: full.location.id, name: "Four" })).toEqual({
      error: "Your plan allows 3 screens. Upgrade to add more.",
    });
    const unset = await customer("UTC");
    expect(await createLicenseCode({ locationId: unset.location.id, name: "New" })).toEqual({
      error: UTC_MESSAGE,
    });
    expect(await prisma.licenseCode.count()).toBe(0);
  });

  it("lists the unused codes, the last made first, with what each is for", async () => {
    const at = await customer();
    const existing = await screen(at);
    await createLicenseCode({ screenId: existing.id });
    await createLicenseCode(null);
    await createLicenseCode(null);
    await createLicenseCode(null);
    const [forScreen, plain, used, cancelled] = await prisma.licenseCode.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    await prisma.licenseCode.update({ where: { id: used.id }, data: { usedAt: new Date() } });
    await cancelLicenseCode(cancelled.id);

    expect(await listLicenseCodes()).toEqual([
      {
        id: plain.id,
        hint: plain.hint,
        createdAt: plain.createdAt,
        customer: null,
        location: null,
        screen: null,
      },
      {
        id: forScreen.id,
        hint: forScreen.hint,
        createdAt: forScreen.createdAt,
        customer: at.org.name,
        location: "Lobby",
        screen: "Front",
      },
    ]);
  });

  it("cancels an unused code, once", async () => {
    await createLicenseCode(null);
    const { id, hint } = await prisma.licenseCode.findFirstOrThrow();

    expect(await cancelLicenseCode(id)).toEqual({});
    expect((await prisma.licenseCode.findFirstOrThrow()).cancelledAt).toBeInstanceOf(Date);
    expect((await entries()).at(-1)).toMatchObject({
      action: "licenseCode.cancel",
      targetId: id,
      metadata: { hint },
    });
    expect(await cancelLicenseCode(id)).toEqual({
      error: "That license code can no longer be cancelled.",
    });
  });

  it("does not cancel a used code", async () => {
    await createLicenseCode(null);
    const { id } = await prisma.licenseCode.findFirstOrThrow();
    await prisma.licenseCode.update({ where: { id }, data: { usedAt: new Date() } });
    expect(await cancelLicenseCode(id)).toHaveProperty("error");
    expect((await prisma.licenseCode.findFirstOrThrow()).cancelledAt).toBeNull();
  });

  it.each([
    ["nothing", undefined],
    ["a filter", { not: "" }],
  ])("cancels no code for %s", async (_label, id) => {
    await createLicenseCode(null);
    expect(await cancelLicenseCode(id as never)).toHaveProperty("error");
    expect((await prisma.licenseCode.findFirstOrThrow()).cancelledAt).toBeNull();
  });
});

describe("deviceFromKey", () => {
  const add = (data: { retiredAt?: Date } = {}) =>
    prisma.device.create({
      data: { serial: "pi-1", keyHash: hashDeviceToken("the-key"), ...data },
    });

  it("answers the device that holds the key", async () => {
    const device = await add();
    expect((await deviceFromKey("the-key"))?.id).toBe(device.id);
  });

  it("answers nothing for another key, no key or the hash itself", async () => {
    await add();
    expect(await deviceFromKey("another")).toBeNull();
    expect(await deviceFromKey("")).toBeNull();
    expect(await deviceFromKey(undefined as never)).toBeNull();
    expect(await deviceFromKey(hashDeviceToken("the-key"))).toBeNull();
  });

  it("answers nothing for a retired device", async () => {
    await add({ retiredAt: new Date() });
    expect(await deviceFromKey("the-key")).toBeNull();
  });
});

const NO_DEVICE = "That Pi no longer exists or is retired.";
const report = (more: Partial<DeviceReport> = {}): DeviceReport => ({
  serial: "pi",
  model: "Raspberry Pi 4 Model B",
  osVersion: "Raspberry Pi OS 13",
  playerVersion: "1.0.0",
  uptimeSeconds: 60,
  temperatureC: 50,
  throttled: 0,
  freeBytes: 1000,
  network: { type: "ethernet", ip: "192.168.1.20" },
  tv: null,
  screenId: null,
  failedVersion: null,
  ...more,
});

let serials = 0;
function pi(data: Prisma.DeviceUncheckedCreateInput | object = {}) {
  serials += 1;
  return prisma.device.create({
    data: { serial: `pi-${serials}`, keyHash: `hash-${serials}-${Date.now()}`, ...data },
  });
}

const reload = (id: string) => prisma.device.findUniqueOrThrow({ where: { id } });
const reloadScreen = (id: string) => prisma.screen.findUniqueOrThrow({ where: { id } });

let tokens = 0;
/** A screen something is paired with. */
async function pairedScreen(at?: Awaited<ReturnType<typeof customer>>, name = "Front") {
  tokens += 1;
  const made = await screen(at ?? (await customer()), name);
  return prisma.screen.update({
    where: { id: made.id },
    data: { deviceTokenHash: `token-${tokens}-${Date.now()}`, status: "ONLINE" },
  });
}

/** Answers once a query on this database is waiting for a row another holds. */
async function somethingWaits() {
  for (;;) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Runs `act` while the move of `deviceId` to `screenId` is made but not yet committed. */
async function whileBeingMoved<T>(deviceId: string, screenId: string, act: () => Promise<T>) {
  let acting!: Promise<T>;
  await prisma.$transaction(async (tx) => {
    await tx.device.update({ where: { id: deviceId }, data: { screenId } });
    acting = act();
    await somethingWaits();
  });
  return acting;
}

describe("enrolment and a Pi being moved", () => {
  it("leaves a previous holder the team has just moved elsewhere its new screen", async () => {
    const at = await customer();
    const wanted = await screen(at, "Wanted");
    const other = await screen(at, "Other");
    const holder = await pi({ screenId: wanted.id });
    const made = await createLicenseCode({ screenId: wanted.id });
    if (!("code" in made)) throw new Error(made.error);

    await whileBeingMoved(holder.id, other.id, () =>
      enrolDevice({ code: made.code, serial: "pi-new", screenToken: null }),
    );

    expect((await reload(holder.id)).screenId).toBe(other.id);
    const enrolled = await prisma.device.findUniqueOrThrow({ where: { serial: "pi-new" } });
    expect(enrolled.screenId).toBe(wanted.id);
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { action: "device.enrol", targetId: enrolled.id },
    });
    expect(entry.metadata).not.toHaveProperty("previousDeviceId");
  });
});

describe("listDevices", () => {
  it("answers each Pi with its customer, location, screen, version and state", async () => {
    const at = await customer();
    const front = await screen(at);
    const seen = new Date(Date.now() - 2 * 60_000);
    const on = await pi({
      serial: "a-on",
      tag: "LS-001",
      screenId: front.id,
      lastSeenAt: seen,
      report: report({ playerVersion: "1.2.0", memoryBytes: 3_980_000_000 }),
    });
    await pi({ serial: "b-off", lastSeenAt: new Date(Date.now() - 4 * 60_000) });
    await pi({ serial: "c-never" });
    await pi({ serial: "d-gone", retiredAt: new Date(), lastSeenAt: new Date(), keyHash: null });

    const rows = await listDevices();

    expect(rows.map((row) => [row.serial, row.state])).toEqual([
      ["a-on", "online"],
      ["b-off", "offline"],
      ["c-never", "offline"],
      ["d-gone", "retired"],
    ]);
    expect(rows[0]).toEqual({
      id: on.id,
      serial: "a-on",
      tag: "LS-001",
      organizationId: at.org.id,
      customer: "Test Org",
      location: "Lobby",
      screen: "Front",
      playerVersion: "1.2.0",
      memoryBytes: 3_980_000_000,
      lastSeenAt: seen,
      state: "online",
      asleep: false,
    });
    expect(rows[2]).toMatchObject({
      tag: null,
      organizationId: null,
      customer: null,
      location: null,
      screen: null,
      playerVersion: null,
      memoryBytes: null,
      lastSeenAt: null,
    });
    expect(JSON.stringify(rows)).not.toContain("hash-");
  });

  it("says a Pi is asleep while it reports and its screen says so", async () => {
    const at = await customer();
    const asleep = async (name: string, serial: string, lastSeenAt: Date) => {
      const on = await screen(at, name);
      await prisma.screen.update({ where: { id: on.id }, data: { asleep: true } });
      return pi({ serial, screenId: on.id, lastSeenAt });
    };
    const reporting = await asleep("Front", "a", new Date());
    await asleep("Back", "b", new Date(Date.now() - 4 * 60_000));

    const rows = await listDevices({ status: "online" });

    // Asleep is still online: the totals and the filter count it so.
    expect(rows.map((row) => [row.serial, row.state, row.asleep])).toEqual([["a", "online", true]]);
    expect((await listDevices({ status: "offline" })).map((row) => row.asleep)).toEqual([false]);
    expect((await deviceDetail(reporting.id))!.asleep).toBe(true);
  });

  it("filters by customer, status and version", async () => {
    const first = await customer();
    const second = await customer();
    await pi({
      serial: "a",
      screenId: (await screen(first)).id,
      lastSeenAt: new Date(),
      report: report({ playerVersion: "1.0.0" }),
    });
    await pi({
      serial: "b",
      screenId: (await screen(second)).id,
      report: report({ playerVersion: "2.0.0" }),
    });
    await pi({ serial: "c", retiredAt: new Date(), report: report({ playerVersion: "2.0.0" }) });

    const serialsFor = async (filter: Parameters<typeof listDevices>[0]) =>
      (await listDevices(filter)).map((row) => row.serial);

    expect(await serialsFor({ organizationId: second.org.id })).toEqual(["b"]);
    expect(await serialsFor({ status: "online" })).toEqual(["a"]);
    expect(await serialsFor({ status: "offline" })).toEqual(["b"]);
    expect(await serialsFor({ status: "retired" })).toEqual(["c"]);
    expect(await serialsFor({ version: "2.0.0" })).toEqual(["b", "c"]);
    expect(await serialsFor({ version: "2.0.0", status: "retired" })).toEqual(["c"]);
    expect(await serialsFor({ organizationId: "", version: "" })).toEqual(["a", "b", "c"]);
  });

  it("ignores a filter that is not text", async () => {
    await pi({ serial: "a" });
    const rows = await listDevices({
      organizationId: { not: "" },
      status: "nonsense",
      version: ["1.0.0"],
    } as never);
    expect(rows).toHaveLength(1);
    expect(await listDevices(null as never)).toHaveLength(1);
  });
});

describe("listTargets", () => {
  it("answers each customer's locations and screens, naming the Pi that holds one", async () => {
    const at = await customer("Europe/Rome");
    const held = await screen(at, "Held");
    const free = await screen(at, "Free");
    await pi({ serial: "holder", screenId: held.id });

    const mine = (await listTargets()).find((target) => target.id === at.org.id);

    expect(mine).toEqual({
      id: at.org.id,
      name: "Test Org",
      locations: [
        {
          id: at.location.id,
          name: "Lobby",
          screens: [
            { id: free.id, name: "Free", heldBy: null },
            { id: held.id, name: "Held", heldBy: "holder" },
          ],
        },
      ],
    });
  });

  it("leaves out a customer with no location", async () => {
    const { org } = await makeOrg();
    expect((await listTargets()).map((target) => target.id)).not.toContain(org.id);
  });
});

describe("assignDevice", () => {
  it("gives a Pi an existing screen, leaving the screen's token for the Pi to replace", async () => {
    const target = await pairedScreen();
    const device = await pi();

    expect(await assignDevice(device.id, { screenId: target.id })).toEqual({});

    expect((await reload(device.id)).screenId).toBe(target.id);
    expect(await reloadScreen(target.id)).toMatchObject({
      deviceTokenHash: target.deviceTokenHash,
      status: "ONLINE",
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "USER",
        action: "device.assign",
        targetType: "Device",
        targetId: device.id,
        metadata: { serial: device.serial, screenId: target.id, previousScreenId: null },
      }),
    ]);
  });

  it("creates a new screen within the customer's plan", async () => {
    const at = await customer();
    const device = await pi();

    expect(await assignDevice(device.id, { locationId: at.location.id, name: "Window" })).toEqual(
      {},
    );

    const made = await prisma.screen.findFirstOrThrow({ where: { organizationId: at.org.id } });
    expect(made.name).toBe("Window");
    expect((await reload(device.id)).screenId).toBe(made.id);
    expect((await entries()).map((entry) => entry.action)).toEqual([
      "device.screen.create",
      "device.assign",
    ]);
  });

  it("returns the plan limit's message when the customer's screens are full", async () => {
    const at = await customer();
    for (const name of ["One", "Two", "Three"]) await screen(at, name);
    const device = await pi();

    expect(await assignDevice(device.id, { locationId: at.location.id, name: "Four" })).toEqual({
      error: "Your plan allows 3 screens. Upgrade to add more.",
    });
    expect((await reload(device.id)).screenId).toBeNull();
  });

  it("refuses a location on UTC", async () => {
    const at = await customer("UTC");
    const existing = await screen(at);
    const device = await pi();

    expect(await assignDevice(device.id, { screenId: existing.id })).toEqual({
      error: UTC_MESSAGE,
    });
    expect(await assignDevice(device.id, { locationId: at.location.id, name: "New" })).toEqual({
      error: UTC_MESSAGE,
    });
    expect((await reload(device.id)).screenId).toBeNull();
  });

  it.each([
    ["by its tag", { tag: "LS-009" }, () => "LS-009"],
    ["by its serial number", {}, (old: { serial: string }) => old.serial],
  ])("moves nothing from another Pi unless confirmed, and names it %s", async (_how, data, name) => {
    const target = await pairedScreen();
    const old = await pi({ screenId: target.id, ...data });
    const replacement = await pi();

    for (const confirmed of [undefined, false, "yes", {}]) {
      expect(
        await assignDevice(replacement.id, { screenId: target.id }, confirmed as never),
      ).toEqual({ heldBy: name(old) });
    }

    expect((await reload(old.id)).screenId).toBe(target.id);
    expect((await reload(replacement.id)).screenId).toBeNull();
    expect(await entries()).toHaveLength(0);
  });

  it("moves a screen another Pi holds once confirmed, and records it for both", async () => {
    const target = await screen(await customer());
    const old = await pi({ screenId: target.id });
    const replacement = await pi();

    expect(await assignDevice(replacement.id, { screenId: target.id }, true)).toEqual({});

    expect((await reload(old.id)).screenId).toBeNull();
    expect((await reload(replacement.id)).screenId).toBe(target.id);
    expect(await entries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "device.unassign",
          targetId: old.id,
          metadata: { serial: old.serial, screenId: target.id },
        }),
        expect.objectContaining({ action: "device.assign", targetId: replacement.id }),
      ]),
    );
    expect(await entries()).toHaveLength(2);
  });

  it("leaves a holder the team has just moved elsewhere its new screen", async () => {
    const at = await customer();
    const wanted = await screen(at, "Wanted");
    const other = await screen(at, "Other");
    const holder = await pi({ screenId: wanted.id });
    const device = await pi();

    const result = await whileBeingMoved(holder.id, other.id, () =>
      assignDevice(device.id, { screenId: wanted.id }, true),
    );

    expect(result).toEqual({});
    expect((await reload(holder.id)).screenId).toBe(other.id);
    expect((await reload(device.id)).screenId).toBe(wanted.id);
    expect((await entries()).map((entry) => entry.action)).toEqual(["device.assign"]);
  });

  it("ends the token the Pi was given on the screen it leaves", async () => {
    const left = await pairedScreen();
    const next = await screen(await customer());
    const device = await pi({ screenId: left.id, screenTokenHash: left.deviceTokenHash });

    await assignDevice(device.id, { screenId: next.id });

    expect(await reloadScreen(left.id)).toMatchObject({
      deviceTokenHash: null,
      status: "UNPAIRED",
    });
  });

  it("leaves a token the Pi was not given", async () => {
    const left = await pairedScreen();
    const next = await screen(await customer());
    const device = await pi({ screenId: left.id });

    await assignDevice(device.id, { screenId: next.id });

    expect((await reloadScreen(left.id)).deviceTokenHash).toBe(left.deviceTokenHash);
  });

  it("changes and records nothing for the screen the Pi already has", async () => {
    const target = await pairedScreen();
    const device = await pi({ screenId: target.id, screenTokenHash: target.deviceTokenHash });

    expect(await assignDevice(device.id, { screenId: target.id })).toEqual({});

    expect((await reloadScreen(target.id)).deviceTokenHash).toBe(target.deviceTokenHash);
    expect(await entries()).toHaveLength(0);
  });

  it("creates no screen for a Pi that is retired or gone", async () => {
    const at = await customer();
    const retired = await pi({ retiredAt: new Date() });
    for (const id of [retired.id, "missing", undefined, { not: "" }]) {
      expect(
        await assignDevice(id as never, { locationId: at.location.id, name: "New" }),
      ).toEqual({ error: NO_DEVICE });
    }
    expect(await prisma.screen.count({ where: { organizationId: at.org.id } })).toBe(0);
  });
});

describe("unassignDevice", () => {
  it("takes the screen from the Pi, ends its token and records it", async () => {
    const held = await pairedScreen();
    const device = await pi({ screenId: held.id, screenTokenHash: held.deviceTokenHash });

    expect(await unassignDevice(device.id)).toEqual({});

    expect((await reload(device.id)).screenId).toBeNull();
    expect(await reloadScreen(held.id)).toMatchObject({
      deviceTokenHash: null,
      status: "UNPAIRED",
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "device.unassign",
        targetId: device.id,
        metadata: { serial: device.serial, screenId: held.id },
      }),
    ]);
  });

  it("ends the token of a Pi whose screen went to another, and records it", async () => {
    const old = await pairedScreen();
    const device = await pi({ screenTokenHash: old.deviceTokenHash });

    expect(await unassignDevice(device.id)).toEqual({});

    expect((await reloadScreen(old.id)).deviceTokenHash).toBeNull();
    expect((await entries()).map((entry) => entry.action)).toEqual(["device.unassign"]);
  });

  it("does nothing to a Pi with no screen", async () => {
    const device = await pi();
    expect(await unassignDevice(device.id)).toEqual({});
    expect(await entries()).toHaveLength(0);
  });

  it("refuses a Pi that is retired or gone", async () => {
    const retired = await pi({ retiredAt: new Date() });
    expect(await unassignDevice(retired.id)).toEqual({ error: NO_DEVICE });
    expect(await unassignDevice(undefined as never)).toEqual({ error: NO_DEVICE });
  });
});

describe("sendCommand", () => {
  it.each(["restart-player", "reboot"] as const)("leaves %s for the Pi", async (command) => {
    const device = await pi();

    expect(await sendCommand(device.id, command)).toEqual({});

    const after = await reload(device.id);
    expect(after.command).toBe(command);
    expect(after.commandAt).toBeInstanceOf(Date);
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "device.command",
        targetId: device.id,
        metadata: { serial: device.serial, command },
      }),
    ]);
  });

  it("refuses another command", async () => {
    const device = await pi();
    expect(await sendCommand(device.id, "rm -rf" as never)).toEqual({
      error: "Choose restart player or restart Pi.",
    });
    expect((await reload(device.id)).command).toBeNull();
    expect(await entries()).toHaveLength(0);
  });

  it("refuses a Pi that is retired or gone", async () => {
    const retired = await pi({ retiredAt: new Date() });
    expect(await sendCommand(retired.id, "reboot")).toEqual({ error: NO_DEVICE });
    expect(await sendCommand({ not: "" } as never, "reboot")).toEqual({ error: NO_DEVICE });
    expect((await reload(retired.id)).command).toBeNull();
    expect(await entries()).toHaveLength(0);
  });
});

describe("retireDevice", () => {
  it("revokes the key, takes the screen and ends its token", async () => {
    const held = await pairedScreen();
    const device = await pi({
      screenId: held.id,
      screenTokenHash: held.deviceTokenHash,
      command: "reboot",
      commandAt: new Date(),
      releaseId: "r1",
      releaseFromVersion: "1.0.0",
      releaseOrderedAt: new Date(),
      installNow: true,
    });

    expect(await retireDevice(device.id)).toEqual({});

    expect(await reload(device.id)).toMatchObject({
      keyHash: null,
      screenId: null,
      screenTokenHash: null,
      command: null,
      commandAt: null,
      releaseId: null,
      releaseFromVersion: null,
      releaseOrderedAt: null,
      installNow: false,
      retiredAt: expect.any(Date),
    });
    expect(await reloadScreen(held.id)).toMatchObject({
      deviceTokenHash: null,
      status: "UNPAIRED",
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "device.retire",
        targetId: device.id,
        metadata: { serial: device.serial, screenId: held.id },
      }),
    ]);
  });

  it("leaves a token the Pi was not given", async () => {
    const shown = await pairedScreen();
    const device = await pi({ screenId: shown.id });

    await retireDevice(device.id);

    expect(await reloadScreen(shown.id)).toMatchObject({
      deviceTokenHash: shown.deviceTokenHash,
      status: "ONLINE",
    });
  });

  it("retires once", async () => {
    const device = await pi();
    await retireDevice(device.id);
    expect(await retireDevice(device.id)).toEqual({ error: NO_DEVICE });
    expect(await retireDevice(undefined as never)).toEqual({ error: NO_DEVICE });
    expect(await entries()).toHaveLength(1);
  });
});

describe("saveDeviceDetails", () => {
  it("saves a trimmed tag and notes, and clears empty ones", async () => {
    const device = await pi();

    expect(await saveDeviceDetails(device.id, { tag: " LS-7 ", notes: " Lobby spare " })).toEqual(
      {},
    );
    expect(await reload(device.id)).toMatchObject({ tag: "LS-7", notes: "Lobby spare" });
    expect(await entries()).toEqual([
      expect.objectContaining({
        action: "device.update",
        targetId: device.id,
        metadata: { serial: device.serial, tag: "LS-7", notes: "Lobby spare" },
      }),
    ]);

    await saveDeviceDetails(device.id, { tag: "  ", notes: "" });
    expect(await reload(device.id)).toMatchObject({ tag: null, notes: null });
  });

  it("refuses what is too long, not text, or for no Pi", async () => {
    const device = await pi({ tag: "keep" });
    expect(await saveDeviceDetails(device.id, { tag: "x".repeat(65), notes: "" })).toEqual({
      error: "A tag can be 64 characters at most.",
    });
    expect(await saveDeviceDetails(device.id, { tag: "", notes: "x".repeat(2001) })).toEqual({
      error: "Notes can be 2000 characters at most.",
    });
    expect(await saveDeviceDetails(device.id, undefined as never)).toHaveProperty("error");
    expect(await saveDeviceDetails("missing", { tag: "", notes: "" })).toEqual({
      error: "That Pi no longer exists.",
    });
    expect(await saveDeviceDetails({ not: "" } as never, { tag: "", notes: "" })).toEqual({
      error: "That Pi no longer exists.",
    });
    expect((await reload(device.id)).tag).toBe("keep");
    expect(await entries()).toHaveLength(0);
  });
});

describe("deviceDetail", () => {
  it("answers the Pi with its report, assignment, TV and history", async () => {
    const at = await customer();
    const target = await screen(at);
    const sent = report({ tv: { make: "SAM", model: "QM43", width: 3840, height: 2160 } });
    const device = await pi({ tag: "LS-9", notes: "Note", report: sent });
    await prisma.tv.create({
      data: { make: "Samsung", model: "QM43C", sizeInches: 43, deviceId: device.id },
    });
    await prisma.user.upsert({
      where: { id: "admin-1" },
      create: { id: "admin-1", email: "admin@x.test", name: "Ada" },
      update: { name: "Ada" },
    });
    await assignDevice(device.id, { screenId: target.id });
    await sendCommand(device.id, "reboot");

    const detail = await deviceDetail(device.id);

    expect(detail).toMatchObject({
      id: device.id,
      serial: device.serial,
      tag: "LS-9",
      notes: "Note",
      state: "offline",
      lastSeenAt: null,
      retiredAt: null,
      report: sent,
      screen: { name: "Front", location: "Lobby", customer: "Test Org" },
      tv: { make: "Samsung", model: "QM43C", sizeInches: 43, serial: null },
    });
    expect(detail!.history.map(({ action, by, command }) => [action, by, command])).toEqual([
      ["device.command", "Ada", "reboot"],
      ["device.assign", "Ada", null],
    ]);
    expect(JSON.stringify(detail)).not.toContain("hash-");
  });

  it("names the system for what a Pi did itself", async () => {
    const made = await createLicenseCode(null);
    if (!("code" in made)) throw new Error(made.error);
    await enrolDevice({ code: made.code, serial: "pi-self", screenToken: null });
    const { id } = await prisma.device.findUniqueOrThrow({ where: { serial: "pi-self" } });

    const detail = await deviceDetail(id);

    expect(detail!.history).toEqual([
      expect.objectContaining({ action: "device.enrol", by: "System" }),
    ]);
    expect(detail).toMatchObject({
      report: null,
      screen: null,
      tv: null,
      pendingRelease: null,
      updateFailed: false,
    });
  });

  it("answers the release sent to the Pi, and that it was sent", async () => {
    const release = await prisma.release.upsert({
      where: { version: "20261230.0100" },
      update: {},
      create: { version: "20261230.0100", storageKey: "platform/releases/d.lsrelease", sizeBytes: 1 },
    });
    const device = await pi({ releaseId: release.id });
    await prisma.auditLog.create({
      data: {
        actorType: "USER",
        actorId: "admin-1",
        action: "device.release",
        targetType: "Device",
        targetId: device.id,
        metadata: { version: release.version },
      },
    });

    const detail = await deviceDetail(device.id);

    expect(detail).toMatchObject({ pendingRelease: "20261230.0100", updateFailed: false });
    expect(detail!.history).toEqual([
      expect.objectContaining({ action: "device.release", version: "20261230.0100" }),
    ]);
  });

  const SENT = "20261230.0100";
  const OLD = "20261101.0000";

  it.each([
    ["has yet to install it", { pending: true, sent: [SENT], running: OLD }, SENT, false],
    ["runs it already", { pending: true, sent: [SENT], running: SENT }, null, false],
    ["could not start it", { pending: true, sent: [SENT], failed: SENT }, null, true],
    ["installed it", { sent: [SENT], running: SENT }, null, false],
    ["rolled it back after the order was over", { sent: [SENT], failed: SENT }, null, true],
    ["rolled back one sent before the last", { sent: [SENT, OLD], failed: SENT }, null, false],
    ["rolled back one and was sent none", { sent: [], failed: SENT }, null, false],
    ["was retired after rolling it back", { sent: [SENT], failed: SENT, retired: true }, null, false],
  ])("says what is pending and failed when the Pi %s", async (_label, given, pending, failed) => {
    const release = await prisma.release.upsert({
      where: { version: SENT },
      update: {},
      create: { version: SENT, storageKey: "platform/releases/d.lsrelease", sizeBytes: 1 },
    });
    const { running = OLD, failed: failedVersion = null } = given as {
      running?: string;
      failed?: string;
    };
    const device = await pi({
      report: report({ playerVersion: running, failedVersion }),
      ...("pending" in given && { releaseId: release.id, releaseFromVersion: OLD }),
      ...("retired" in given && { retiredAt: new Date() }),
    });
    for (const [index, version] of given.sent.entries()) {
      await prisma.auditLog.create({
        data: {
          actorType: "USER",
          actorId: "admin-1",
          action: "device.release",
          targetType: "Device",
          targetId: device.id,
          metadata: { version },
          createdAt: new Date(Date.UTC(2026, 11, 1, index)),
        },
      });
    }

    expect(await deviceDetail(device.id)).toMatchObject({
      pendingRelease: pending,
      updateFailed: failed,
    });
  });

  it.each([
    ["is on UTC", "UTC", {}, true],
    ["names no zone", "Eastern", {}, true],
    ["was told to install now too long ago", "UTC", { installNow: true, hoursAgo: 1 }, true],
    ["was just told to install now", "UTC", { installNow: true, hoursAgo: 0 }, false],
    ["has a time zone", "America/Chicago", {}, false],
  ])("says whether the release waits for a time zone when the location %s", async (
    _label,
    zone,
    given,
    waits,
  ) => {
    const release = await prisma.release.upsert({
      where: { version: SENT },
      update: {},
      create: { version: SENT, storageKey: "platform/releases/d.lsrelease", sizeBytes: 1 },
    });
    const at = await screen(await customer(zone));
    const { installNow = false, hoursAgo = 0 } = given as {
      installNow?: boolean;
      hoursAgo?: number;
    };
    const device = await pi({
      screenId: at.id,
      report: report({ playerVersion: OLD }),
      releaseId: release.id,
      releaseFromVersion: OLD,
      releaseOrderedAt: new Date(Date.now() - hoursAgo * 3_600_000),
      installNow,
    });

    expect(await deviceDetail(device.id)).toMatchObject({
      pendingRelease: SENT,
      needsTimeZone: waits,
    });
  });

  it("asks for no time zone with no screen, or nothing to install", async () => {
    const at = await screen(await customer("UTC"));
    const idle = await pi({ screenId: at.id });
    const spare = await pi();

    for (const { id } of [idle, spare]) {
      expect(await deviceDetail(id)).toMatchObject({ needsTimeZone: false });
    }
  });

  it("answers nothing for a Pi that does not exist", async () => {
    expect(await deviceDetail("missing")).toBeNull();
    expect(await deviceDetail({ not: "" } as never)).toBeNull();
  });
});

describe("saveDeviceHours", () => {
  const week = [null, [600, 1080], null, null, null, null, null];

  it("sets and removes the hours of the screen the Pi plays", async () => {
    const at = await pairedScreen();
    const { id } = await pi({ screenId: at.id });

    expect(await saveDeviceHours(id, at.id, JSON.stringify(week))).toEqual({});
    expect((await reloadScreen(at.id)).hours).toEqual(week);
    expect((await deviceDetail(id))!.screen).toMatchObject({ id: at.id, hours: week });
    expect(await saveDeviceHours(id, at.id, "")).toEqual({});
    expect((await reloadScreen(at.id)).hours).toBeNull();
    expect((await deviceDetail(id))!.history[0]!.action).toBe("device.hours");
  });

  it("changes no screen the Pi has since been moved to", async () => {
    const shown = await pairedScreen();
    const now = await pairedScreen();
    const { id } = await pi({ screenId: now.id });

    expect((await saveDeviceHours(id, shown.id, JSON.stringify(week))).error).toBe(
      "This Pi has another screen now. Reload the page.",
    );
    expect((await reloadScreen(now.id)).hours).toBeNull();
    expect((await reloadScreen(shown.id)).hours).toBeNull();
  });

  it("refuses a Pi with no screen, a retired one and hours it cannot read", async () => {
    const at = await pairedScreen();
    const playing = await pi({ screenId: at.id });
    const inStock = await pi();
    const retired = await pi({ retiredAt: new Date() });

    expect((await saveDeviceHours(inStock.id, at.id, "")).error).toBe(
      "This Pi has another screen now. Reload the page.",
    );
    expect((await saveDeviceHours(retired.id, at.id, "")).error).toBe(NO_DEVICE);
    expect((await saveDeviceHours(playing.id, at.id, "[1]")).error).toBe(
      "Check the working hours.",
    );
    expect((await reloadScreen(at.id)).hours).toBeNull();
  });

  it("refuses hours for a location with no time zone", async () => {
    const at = await pairedScreen(await customer("UTC"));
    const { id } = await pi({ screenId: at.id });

    expect((await saveDeviceHours(id, at.id, JSON.stringify(week))).error).toMatch(
      /time zone first/,
    );
  });
});

describe("removed screens and locations", () => {
  const removed = { archivedAt: new Date() };

  it("are not offered, and cannot be given a Pi", async () => {
    const at = await customer();
    const gone = await screen(at, "Gone");
    await prisma.screen.update({ where: { id: gone.id }, data: removed });
    const closed = await prisma.location.create({
      data: { organizationId: at.org.id, name: "Closed", ...removed },
    });

    const offered = (await listTargets()).find((c) => c.id === at.org.id)!.locations;
    expect(offered.map((l) => [l.name, l.screens])).toEqual([["Lobby", []]]);
    expect(await screenFor({ screenId: gone.id })).toHaveProperty("error");
    expect(await screenFor({ locationId: closed.id, name: "New" })).toHaveProperty("error");
  });

  it("leave a Pi enrolled with a code for a removed screen unassigned", async () => {
    const wanted = await screen(await customer(), "Wanted");
    const made = await createLicenseCode({ screenId: wanted.id });
    if (!("code" in made)) throw new Error(made.error);
    await prisma.screen.update({ where: { id: wanted.id }, data: removed });

    await enrolDevice({ code: made.code, serial: "pi-late", screenToken: null });

    const pi = await prisma.device.findUniqueOrThrow({ where: { serial: "pi-late" } });
    expect(pi.screenId).toBeNull();
  });
});

describe("removed screens in the Admin's lists", () => {
  it("shows a code for one as being for no screen", async () => {
    const wanted = await screen(await customer(), "Wanted");
    await createLicenseCode({ screenId: wanted.id });
    await prisma.screen.update({ where: { id: wanted.id }, data: { archivedAt: new Date() } });

    const [code] = await listLicenseCodes();

    expect(code).toMatchObject({ customer: null, location: null, screen: null });
  });

  it("leaves out a customer whose locations are all removed", async () => {
    const at = await customer();
    await prisma.location.update({
      where: { id: at.location.id },
      data: { archivedAt: new Date() },
    });

    expect((await listTargets()).find((c) => c.id === at.org.id)).toBeUndefined();
  });
});
