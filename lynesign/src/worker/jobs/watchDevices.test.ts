import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { checkIn } from "@/lib/devices/checkin";
import type { DeviceReport } from "@/lib/devices/types";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { appAnswers, createWatch, watchDevices } from "@/worker/jobs/watchDevices";

vi.stubEnv("AUTH_URL", "https://app.example.test");

const NOW = new Date("2026-12-31T18:00:00.000Z");
const ago = (minutes: number, now = NOW) => new Date(now.getTime() - minutes * 60_000);
const later = (minutes: number) => ago(-minutes);

let made = 0;
const person = (email: string, platformRole: "OWNER" | "MANAGER" | "SUPPORT" | null, removed = false) =>
  prisma.user.create({
    data: { email, platformRole, platformRemovedAt: removed ? NOW : null },
  });

/** A Pi on a screen of its own, last heard this many minutes before now. */
async function pi(silent: number, { location = "Wash and Fold", hours = undefined as unknown } = {}) {
  made += 1;
  const org = await prisma.organization.create({ data: { name: "Acme", slug: `watch-${made}` } });
  const place = await prisma.location.create({
    data: {
      organizationId: org.id,
      name: location,
      timeZone: "America/Chicago",
      hours: hours as never,
    },
  });
  const screen = await prisma.screen.create({
    data: { organizationId: org.id, locationId: place.id, name: "Front" },
  });
  return prisma.device.create({
    data: {
      serial: `serial-${made}`,
      tag: `LS-${made}`,
      keyHash: `key-${made}`,
      screenId: screen.id,
      lastSeenAt: ago(silent),
    },
  });
}

const report: DeviceReport = {
  serial: "serial-1",
  model: "Raspberry Pi 4",
  osVersion: "12",
  playerVersion: "1",
  uptimeSeconds: 1,
  temperatureC: null,
  throttled: null,
  freeBytes: null,
  network: { type: "ethernet", ip: null },
  tv: null,
  screenId: null,
  failedVersion: null,
};

const mail = () => prisma.outboundEmail.findMany({ orderBy: { to: "asc" } });
const outages = () => prisma.deviceOutage.findMany({ orderBy: { startedAt: "asc" } });
const heard = (id: string, at: Date) =>
  prisma.device.update({ where: { id }, data: { lastSeenAt: at } });

beforeEach(async () => {
  await resetDb();
  await seedPlans();
  made = 0;
  await person("owner@lyne.test", "OWNER");
  await person("manager@lyne.test", "MANAGER");
  await person("support@lyne.test", "SUPPORT");
  await person("gone@lyne.test", "OWNER", true);
  await person("customer@acme.test", null);
});

describe("watchDevices", () => {
  it("records a Pi that is down and tells each Owner and Manager, once", async () => {
    const down = await pi(11);

    expect(await watchDevices(NOW)).toEqual({ down: 1, back: 0 });

    expect(await outages()).toMatchObject([
      {
        deviceId: down.id,
        customer: "Acme",
        location: "Wash and Fold",
        screen: "Front",
        startedAt: ago(11),
        endedAt: null,
      },
    ]);
    const sent = await mail();
    expect(sent.map((m) => m.to)).toEqual(["manager@lyne.test", "owner@lyne.test"]);
    expect(sent[0].subject).toBe("LyneSign: Pi down at Wash and Fold");
    for (const text of ["LS-1", "Acme", "Front", "Dec 31, 11:49 AM CST"]) {
      expect(sent[0].html).toContain(text);
    }
    expect(sent[0].html).toContain(`href="https://app.example.test/admin/devices/${down.id}"`);

    expect(await watchDevices(later(1))).toEqual({ down: 0, back: 0 });
    expect(await mail()).toHaveLength(2);
  });

  it("tells once when it is back", async () => {
    const down = await pi(11);
    await watchDevices(NOW);
    await prisma.outboundEmail.deleteMany();

    await heard(down.id, later(20));
    expect(await watchDevices(later(21))).toEqual({ down: 0, back: 1 });

    expect((await outages())[0].endedAt).toEqual(later(21));
    const sent = await mail();
    expect(sent.map((m) => m.to)).toEqual(["manager@lyne.test", "owner@lyne.test"]);
    expect(sent[0].subject).toBe("LyneSign: Pi back at Wash and Fold");
    expect(sent[0].html).toContain("32 minutes");
    expect(await watchDevices(later(22))).toEqual({ down: 0, back: 0 });
  });

  it("puts Pis that failed together in one email", async () => {
    await pi(10);
    await pi(9, { location: "Corner Cafe" });
    await pi(2);

    expect(await watchDevices(NOW)).toEqual({ down: 2, back: 0 });

    const sent = await mail();
    expect(sent).toHaveLength(2);
    expect(sent[0].subject).toBe("LyneSign: 2 Pis down");
    expect(sent[0].html).toContain("Wash and Fold");
    expect(sent[0].html).toContain("Corner Cafe");
  });

  it("says nothing of a Pi in stock, a retired one or one outside its hours", async () => {
    const stock = await pi(60);
    await prisma.device.update({ where: { id: stock.id }, data: { screenId: null } });
    const retired = await pi(60);
    await prisma.device.update({ where: { id: retired.id }, data: { retiredAt: NOW } });
    // Closed every day.
    await pi(60, { hours: [null, null, null, null, null, null, null] });
    await pi(8);

    expect(await watchDevices(NOW)).toEqual({ down: 0, back: 0 });
    expect(await mail()).toEqual([]);
  });

  it("closes the outage of a Pi taken off its screen, saying nothing", async () => {
    const down = await pi(11);
    await watchDevices(NOW);
    await prisma.outboundEmail.deleteMany();
    await prisma.device.update({ where: { id: down.id }, data: { screenId: null } });

    expect(await watchDevices(later(1))).toEqual({ down: 0, back: 0 });

    expect((await outages())[0].endedAt).toEqual(later(1));
    expect(await mail()).toEqual([]);
  });

  it("counts silence only from when the watching began", async () => {
    await pi(600);

    expect(await watchDevices(NOW, ago(1))).toEqual({ down: 0, back: 0 });
    expect(await watchDevices(later(9), ago(1))).toEqual({ down: 1, back: 0 });
  });

  // Its hours began 9 minutes ago, so it is not down yet, whoever else is.
  it("does not put a Pi in with others it did not fail with", async () => {
    await pi(600, { hours: [null, null, null, null, [711, 1020], null, null] });
    await pi(10, { location: "Corner Cafe" });
    await pi(8, { location: "Deli" });

    expect(await watchDevices(NOW)).toEqual({ down: 2, back: 0 });

    expect((await outages()).map((o) => o.location)).toEqual(["Corner Cafe", "Deli"]);
  });

  it("closes a moved Pi's outage without a word, and watches its new screen", async () => {
    const moved = await pi(11);
    await watchDevices(NOW);
    await prisma.outboundEmail.deleteMany();
    const other = await pi(1, { location: "Corner Cafe" });
    const { screenId } = other;
    await prisma.device.update({ where: { id: other.id }, data: { screenId: null } });
    await prisma.device.update({
      where: { id: moved.id },
      data: { screenId, lastSeenAt: later(1) },
    });

    expect(await watchDevices(later(1))).toEqual({ down: 0, back: 0 });

    expect((await outages())[0].endedAt).toEqual(later(1));
    expect(await mail()).toEqual([]);
  });

  it("measures an outage to the Pi's first check-in, however late the look", async () => {
    const down = await pi(11);
    await watchDevices(NOW);
    await prisma.outboundEmail.deleteMany();

    await checkIn(down, report, later(20));
    await checkIn(down, report, later(21));
    expect((await outages())[0].endedAt).toEqual(later(20));

    expect(await watchDevices(later(3000), later(3000))).toEqual({ down: 0, back: 1 });
    expect((await mail())[0].html).toContain("31 minutes");
    await prisma.outboundEmail.deleteMany();
    expect(await watchDevices(later(3001), later(3000))).toEqual({ down: 0, back: 0 });
  });

  it("writes a name with markup as text", async () => {
    await pi(11, { location: "<b>Bold</b> Cafe" });
    await watchDevices(NOW);

    expect((await mail())[0].html).toContain("&lt;b&gt;Bold&lt;/b&gt; Cafe");
  });
});

describe("createWatch", () => {
  const counted: Date[] = [];
  let answers = true;
  let fails = false;
  const look = async (_now: Date, since?: Date) => {
    if (fails) throw new Error("no database");
    counted.push(since!);
    return { down: 0, back: 0 };
  };
  beforeEach(() => {
    counted.length = 0;
    answers = true;
    fails = false;
  });
  const watch = () => createWatch(async () => answers, look);

  it("starts counting again after a gap in the watching", async () => {
    const tick = watch();

    for (const minutes of [0, 1, 3, 63, 64]) await tick(later(minutes));

    expect(counted).toEqual([NOW, NOW, NOW, later(63), later(63)]);
  });

  // No Pi can report while the app is down, so its silence says nothing.
  it("does not look, or count the time, while the app does not answer", async () => {
    const tick = watch();
    await tick(NOW);

    answers = false;
    for (const minutes of [1, 2, 3, 4]) await tick(later(minutes));
    answers = true;
    await tick(later(5));

    expect(counted).toEqual([NOW, later(5)]);
  });

  it("does not count the time of looks that failed", async () => {
    const tick = watch();
    await tick(NOW);

    fails = true;
    for (const minutes of [1, 2, 3, 4]) {
      await expect(tick(later(minutes))).rejects.toThrow("no database");
    }
    fails = false;
    await tick(later(5));

    expect(counted).toEqual([NOW, later(5)]);
  });
});

describe("appAnswers", () => {
  it("is whether the health check succeeds", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetch);
    expect(await appAnswers()).toBe(true);
    expect(fetch.mock.calls[0][0]).toBe("https://app.example.test/api/health");

    fetch.mockResolvedValue({ ok: false });
    expect(await appAnswers()).toBe(false);
    fetch.mockRejectedValue(new Error("refused"));
    expect(await appAnswers()).toBe(false);
    vi.unstubAllGlobals();
    vi.stubEnv("AUTH_URL", "https://app.example.test");
  });
});
