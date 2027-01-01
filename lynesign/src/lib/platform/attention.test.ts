import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { needsAttention } from "@/lib/platform/attention";
import { resetDb, seedPlans } from "@/test/helpers/db";

let platformRole: PlatformRole | null = "SUPPORT";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "admin-1", email: "admin@x.test", platformRole } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

// 12:00 on a Thursday in Chicago.
const NOW = new Date("2026-12-31T18:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const DAY_MINUTES = 24 * 60;
const HEALTHY = {
  serial: "s",
  model: "Raspberry Pi 4",
  osVersion: "bookworm",
  playerVersion: "1",
  uptimeSeconds: 100_000,
  temperatureC: 50,
  throttled: 0,
  freeBytes: 20_000_000_000,
  network: { type: "wifi", ip: "10.0.0.2" },
  tv: { make: "ABC", model: "TV", width: 1920, height: 1080 },
  screenId: null,
  failedVersion: null,
};
/** Every day from `opens`, in minutes, to 20:00. */
const openFrom = (opens: number) => Array.from({ length: 7 }, () => [opens, 20 * 60]);
/** Only just open, at noon. */
const JUST_OPENED = openFrom(11 * 60 + 30);

let made = 0;
type Options = {
  silent?: number;
  report?: Record<string, unknown> | null;
  onScreen?: boolean;
  playedMinutesAgo?: number | null;
  screen?: Record<string, unknown>;
  timeZone?: string;
  hours?: unknown;
  device?: Record<string, unknown>;
};

/** A Pi heard a moment ago, healthy and playing, unless told otherwise. */
async function pi({
  silent = 1,
  report = {},
  onScreen = true,
  playedMinutesAgo = 5,
  screen = {},
  timeZone = "America/Chicago",
  hours,
  device = {},
}: Options = {}) {
  made += 1;
  let screenId: string | null = null;
  if (onScreen) {
    const org = await prisma.organization.create({ data: { name: "Acme", slug: `att-${made}` } });
    const location = await prisma.location.create({
      data: { organizationId: org.id, name: "Lobby", timeZone, hours: hours as never },
    });
    const created = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        name: "Front",
        nowPlaying: { source: "playlist" },
        ...screen,
      },
    });
    screenId = created.id;
    if (playedMinutesAgo !== null) {
      await prisma.playbackEvent.create({
        data: {
          id: `att-${made}`,
          organizationId: org.id,
          screenId,
          source: "playlist",
          airedAt: ago(playedMinutesAgo),
          durationSeconds: 10,
        },
      });
    }
  }
  return prisma.device.create({
    data: {
      serial: `serial-${made}`,
      tag: `LS-${made}`,
      screenId,
      lastSeenAt: ago(silent),
      enrolledAt: ago(30 * 24 * 60),
      report: report === null ? undefined : ({ ...HEALTHY, ...report } as never),
      ...device,
    },
  });
}

const problems = async () => (await needsAttention(NOW)).map((row) => `${row.name}: ${row.problem}`);

beforeEach(async () => {
  await resetDb();
  await seedPlans();
  platformRole = "SUPPORT";
  made = 0;
});

describe("needsAttention", () => {
  it("is for the LyneSign team only", async () => {
    platformRole = null;

    await expect(needsAttention(NOW)).rejects.toThrow("NOT_FOUND");
  });

  it("has nothing to say about a healthy Pi that is playing", async () => {
    await pi();

    expect(await needsAttention(NOW)).toEqual([]);
  });

  it("names a screen that has played nothing for an hour, with where it is", async () => {
    const stuck = await pi({ playedMinutesAgo: 61 });

    expect(await needsAttention(NOW)).toEqual([
      {
        deviceId: stuck.id,
        name: "LS-1",
        customer: "Acme",
        location: "Lobby",
        problem: "Nothing played for 1 hour",
        fix: "Check its content, then restart the player",
      },
    ]);
  });

  it("does not expect plays of a screen asleep, only just open, or showing a canvas", async () => {
    await pi({ playedMinutesAgo: null, screen: { asleep: true } });
    await pi({ playedMinutesAgo: null, hours: JUST_OPENED });
    // A canvas of words and clocks records no plays.
    await pi({ playedMinutesAgo: null, screen: { nowPlaying: { source: "canvas" } } });

    expect(await problems()).toEqual([]);
  });

  it("does not expect them of a customer whose account is suspended", async () => {
    await pi({ playedMinutesAgo: null });
    await prisma.organization.updateMany({ data: { suspendedAt: ago(DAY_MINUTES) } });

    expect(await problems()).toEqual([]);
  });

  it("gives a Pi that has just started an hour to play", async () => {
    await pi({ playedMinutesAgo: null, report: { uptimeSeconds: 600 } });
    await pi({ playedMinutesAgo: null, device: { enrolledAt: ago(30) } });

    expect(await problems()).toEqual([]);
  });

  it("does expect them of a screen showing nothing at all", async () => {
    await pi({ playedMinutesAgo: null, screen: { nowPlaying: { source: "none" } } });
    await pi({ playedMinutesAgo: null, hours: openFrom(8 * 60) });

    expect(await problems()).toEqual([
      "LS-1: Nothing played for 1 hour",
      "LS-2: Nothing played for 1 hour",
    ]);
  });

  it("reads power, heat, storage and the TV from what the Pi reports", async () => {
    await pi({ report: { throttled: 0x10000 } });
    await pi({ report: { temperatureC: 82.4 } });
    await pi({ report: { freeBytes: 500_000_000 } });
    await pi({ screen: { lowSpace: true } });
    await pi({ report: { tv: null } });
    // A TV in standby may not answer.
    await pi({ report: { tv: null }, screen: { asleep: true } });
    // Capped for heat long ago, not short of power.
    await pi({ report: { throttled: 0x80000, temperatureC: 79.9 } });

    expect(await problems()).toEqual([
      "LS-1: Power supply too weak",
      "LS-2: Running hot (82°C)",
      "LS-3: Storage almost full",
      "LS-4: Storage almost full",
      "LS-5: No TV detected",
    ]);
  });

  it("leaves out a Pi that is silent, which is down or offline, and a retired one", async () => {
    await pi({ silent: 5, report: { throttled: 1 }, playedMinutesAgo: null });
    await pi({ report: { throttled: 1 }, device: { retiredAt: NOW } });

    expect(await problems()).toEqual([]);
  });

  it("checks a Pi in stock for its own faults only", async () => {
    await pi({ onScreen: false, report: { throttled: 1, tv: null } });

    expect(await needsAttention(NOW)).toMatchObject([
      { customer: null, location: null, problem: "Power supply too weak" },
    ]);
  });

  it("names an update that failed, and one that has not gone in", async () => {
    const release = await prisma.release.create({
      data: { version: "2", storageKey: "platform/releases/2", sizeBytes: 1 },
    });
    const sentTo = async (options: Options) => {
      const made = await pi(options);
      await prisma.auditLog.create({
        data: {
          actorType: "USER",
          action: "device.release",
          targetType: "Device",
          targetId: made.id,
          metadata: { version: "2" },
        },
      });
    };
    const ordered = (hoursAgo: number) => ({
      releaseId: release.id,
      releaseFromVersion: "1",
      releaseOrderedAt: ago(hoursAgo * 60),
    });
    await sentTo({ report: { failedVersion: "2" } });
    await sentTo({ device: ordered(25) });
    await sentTo({ device: ordered(2) });
    await sentTo({ device: ordered(2), timeZone: "UTC" });

    expect((await needsAttention(NOW)).map((row) => [row.name, row.problem, row.fix])).toEqual([
      ["LS-1", "Update failed", "Send a newer release"],
      ["LS-4", "Update waiting: no time zone", "Set the ZIP code of its location"],
      ["LS-2", "Update 2 not installed", "Send it again with Install now"],
    ]);
  });
});
