/**
 * Sponsors and break settings: only an Owner or a Manager changes them, a logo is
 * judged by its own bytes, and every input is hostile.
 */

import { randomUUID } from "node:crypto";
import type { PlatformRole, Prisma } from "@prisma/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { prisma } from "@/lib/db/root";
import {
  activeSponsors,
  breakSettings,
  listSponsors,
  saveBreakSettings,
  saveSponsor,
  setSponsorEnabled,
  sponsorCounts,
} from "@/lib/platform/sponsors";
import { storage } from "@/lib/storage";
import { jpegHeader, pngHeader } from "@/test/helpers/images";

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

const PNG = pngHeader(8, 8);
const JPEG = jpegHeader(8, 8);

/** A file that starts with `head` and is `size` bytes long. */
function file(head: number[], { size = 64, name = "logo.png", type = "image/png" } = {}) {
  const bytes = new Uint8Array(size);
  bytes.set(head.slice(0, size));
  return new File([bytes], name, { type });
}

const textFile = (text: string, name: string, type: string) => new File([text], name, { type });

type Fields = Record<string, string | string[] | File | undefined>;

/** The sponsor form as the browser posts it. A field given as undefined is left out. */
function form(fields: Fields = {}): FormData {
  const all: Fields = {
    name: "Acme Coffee",
    startsOn: "2026-12-01",
    endsOn: "2026-12-31",
    where: "everywhere",
    logo: file(PNG),
    ...fields,
  };
  const data = new FormData();
  for (const [key, value] of Object.entries(all)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach((one) => data.append(key, one));
    else data.set(key, value);
  }
  return data;
}

const entries = () =>
  prisma.auditLog.findMany({
    where: { actorId: "admin-1" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

async function only() {
  const sponsors = await prisma.sponsor.findMany();
  expect(sponsors).toHaveLength(1);
  return sponsors[0];
}

const day = (date: string) => new Date(`${date}T00:00:00Z`);

function sponsor(data: Partial<Prisma.SponsorCreateInput> = {}) {
  const logoId = randomUUID().replaceAll("-", "");
  return prisma.sponsor.create({
    data: {
      name: "Sponsor",
      logoId,
      logoKey: `platform/sponsors/${logoId}.png`,
      startsOn: day("2026-12-01"),
      endsOn: day("2026-12-31"),
      states: [],
      ...data,
    },
  });
}

beforeEach(async () => {
  signedIn = true;
  platformRole = "OWNER";
  await prisma.sponsor.deleteMany();
  await prisma.breakSettings.deleteMany();
  await prisma.auditLog.deleteMany({ where: { actorId: "admin-1" } });
});

afterEach(async () => {
  vi.restoreAllMocks();
  // The bucket is shared with the dev app, so only what these tests stored goes.
  for (const { logoKey } of await prisma.sponsor.findMany()) await storage.deleteObject(logoKey);
});

const guarded: [string, () => Promise<unknown>][] = [
  ["listSponsors", () => listSponsors()],
  ["sponsorCounts", () => sponsorCounts()],
  ["saveSponsor", () => saveSponsor(form())],
  ["setSponsorEnabled", () => setSponsorEnabled("s1", false)],
  ["saveBreakSettings", () => saveBreakSettings(5, 20)],
];

describe("who may manage breaks", () => {
  async function expectNothingWritten(put: { mock: { calls: unknown[] } }) {
    expect(await prisma.sponsor.count()).toBe(0);
    expect(await prisma.breakSettings.count()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(put.mock.calls).toEqual([]);
  }

  it.each(guarded)("refuses %s to Support and to a customer", async (_, call) => {
    const put = vi.spyOn(storage, "putObject");

    for (const role of ["SUPPORT", null] as const) {
      platformRole = role;
      await expect(call()).rejects.toThrow("NOT_FOUND");
    }
    await expectNothingWritten(put);
  });

  it.each(guarded)("refuses %s to someone signed out", async (_, call) => {
    const put = vi.spyOn(storage, "putObject");
    signedIn = false;

    await expect(call()).rejects.toThrow("REDIRECT:/login");
    await expectNothingWritten(put);
  });

  it("lets a Manager", async () => {
    platformRole = "MANAGER";

    expect(await saveSponsor(form())).toEqual({});
    expect(await saveBreakSettings(5, 20)).toEqual({});
    expect(await listSponsors()).toHaveLength(1);
  });
});

describe("break settings", () => {
  it("are 3 minutes and 15 seconds until saved", async () => {
    signedIn = false;

    expect(await breakSettings()).toEqual({ everyMinutes: 3, seconds: 15 });
  });

  it("are saved over one row, with an audit entry each time", async () => {
    expect(await saveBreakSettings(5, 20)).toEqual({});
    expect(await saveBreakSettings(10, 30)).toEqual({});

    expect(await breakSettings()).toEqual({ everyMinutes: 10, seconds: 30 });
    expect(await prisma.breakSettings.findMany()).toEqual([
      { id: "platform", everyMinutes: 10, seconds: 30 },
    ]);
    const logged = await entries();
    expect(logged).toHaveLength(2);
    expect(logged[1]).toMatchObject({
      organizationId: null,
      actorType: "USER",
      action: "breaks.settings",
      targetType: "BreakSettings",
      targetId: "platform",
      metadata: { everyMinutes: 10, seconds: 30 },
    });
  });

  it.each([
    [1, 5],
    [60, 60],
  ])("may be %s minutes and %s seconds", async (everyMinutes, seconds) => {
    expect(await saveBreakSettings(everyMinutes, seconds)).toEqual({});
  });

  const everyRefusal = "Breaks can be every 1 to 60 minutes.";
  const secondsRefusal = "A break can last 5 to 60 seconds.";

  it.each([
    [0, 15, everyRefusal],
    [61, 15, everyRefusal],
    [1.5, 15, everyRefusal],
    [Number.NaN, 15, everyRefusal],
    ["3" as unknown as number, 15, everyRefusal],
    [undefined as unknown as number, 15, everyRefusal],
    [3, 4, secondsRefusal],
    [3, 61, secondsRefusal],
    [3, 7.5, secondsRefusal],
    [3, null as unknown as number, secondsRefusal],
  ])("refuses %s minutes and %s seconds", async (everyMinutes, seconds, error) => {
    expect(await saveBreakSettings(everyMinutes, seconds)).toEqual({ error });
    expect(await prisma.breakSettings.count()).toBe(0);
    expect(await entries()).toEqual([]);
  });
});

describe("adding a sponsor", () => {
  it("stores it with its logo, and logs it", async () => {
    expect(await saveSponsor(form({ name: "  Acme Coffee  " }))).toEqual({});

    const saved = await only();
    expect(saved).toMatchObject({
      name: "Acme Coffee",
      startsOn: day("2026-12-01"),
      endsOn: day("2026-12-31"),
      states: [],
      enabled: true,
    });
    expect(saved.logoId).toMatch(/^[a-z0-9]+$/);
    expect(saved.logoKey).toBe(`platform/sponsors/${saved.logoId}.png`);
    expect(await storage.headObject(saved.logoKey)).toEqual({
      sizeBytes: 64,
      contentType: "image/png",
    });

    const logged = await entries();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      organizationId: null,
      actorType: "USER",
      action: "sponsor.create",
      targetType: "Sponsor",
      targetId: saved.id,
      metadata: { name: "Acme Coffee", startsOn: "2026-12-01", endsOn: "2026-12-31", states: [] },
    });
  });

  it("judges a logo by its first bytes, not by its name or declared type", async () => {
    const logo = file(JPEG, { name: "logo.txt", type: "text/plain" });

    expect(await saveSponsor(form({ logo }))).toEqual({});

    const saved = await only();
    expect(saved.logoKey).toBe(`platform/sponsors/${saved.logoId}.jpg`);
    expect((await storage.headObject(saved.logoKey))?.contentType).toBe("image/jpeg");
  });

  it("takes a logo of 500 KB", async () => {
    expect(await saveSponsor(form({ logo: file(PNG, { size: 500 * 1024 }) }))).toEqual({});
  });

  it.each([
    ["PNG", pngHeader(4000, 4000)],
    ["JPEG", jpegHeader(4000, 4000)],
  ])("takes a %s logo of 4000 pixels a side", async (_, head) => {
    expect(await saveSponsor(form({ logo: file(head) }))).toEqual({});
  });

  it("gives every uploaded logo its own id", async () => {
    await saveSponsor(form());
    await saveSponsor(form());

    const ids = (await prisma.sponsor.findMany()).map((s) => s.logoId);
    expect(new Set(ids).size).toBe(2);
  });

  it("keeps the chosen states, once each", async () => {
    const states = ["FL", "GA", "FL"];

    expect(await saveSponsor(form({ where: "states", states }))).toEqual({});
    expect((await only()).states).toEqual(["FL", "GA"]);
  });

  it("ignores ticked states when it appears everywhere", async () => {
    expect(await saveSponsor(form({ states: ["FL"] }))).toEqual({});
    expect((await only()).states).toEqual([]);
  });

  it("may run for a single day", async () => {
    expect(await saveSponsor(form({ endsOn: "2026-12-01" }))).toEqual({});
  });

  const NOT_AN_IMAGE = "The logo must be a PNG or JPEG image.";
  const TOO_BIG = "The logo must be 500 KB or smaller.";
  const TOO_LARGE = "The logo must be 4000 pixels or smaller on each side.";
  const NO_SIZE = "The logo's size could not be read. Save it again as a PNG or JPEG.";

  it.each<[string, Fields, string]>([
    ["no name", { name: undefined }, "Enter the sponsor's name."],
    ["a blank name", { name: "   " }, "Enter the sponsor's name."],
    ["a file for a name", { name: file(PNG) }, "Enter the sponsor's name."],
    ["no logo", { logo: undefined }, "Choose a logo."],
    ["an untouched file field", { logo: new File([], "") }, "Choose a logo."],
    ["text for a logo", { logo: "logo.png" }, "Choose a logo."],
    [
      "an SVG",
      { logo: textFile('<svg xmlns="http://www.w3.org/2000/svg"/>', "logo.svg", "image/svg+xml") },
      NOT_AN_IMAGE,
    ],
    ["a text file named .png", { logo: textFile("hello", "logo.png", "image/png") }, NOT_AN_IMAGE],
    ["a GIF", { logo: textFile("GIF89a......", "logo.gif", "image/gif") }, NOT_AN_IMAGE],
    ["half a PNG signature", { logo: file(PNG, { size: 4 }) }, NOT_AN_IMAGE],
    ["an empty file", { logo: new File([], "logo.png") }, NOT_AN_IMAGE],
    ["a 600 KB image", { logo: file(PNG, { size: 600 * 1024 }) }, TOO_BIG],
    ["one byte over 500 KB", { logo: file(PNG, { size: 500 * 1024 + 1 }) }, TOO_BIG],
    ["a PNG too wide", { logo: file(pngHeader(4001, 100)) }, TOO_LARGE],
    ["a PNG too tall", { logo: file(pngHeader(100, 4001)) }, TOO_LARGE],
    ["a small file of a huge PNG", { logo: file(pngHeader(10_000, 10_000)) }, TOO_LARGE],
    ["a JPEG too wide", { logo: file(jpegHeader(4001, 100)) }, TOO_LARGE],
    ["a JPEG too tall", { logo: file(jpegHeader(100, 4001)) }, TOO_LARGE],
    ["a PNG with no size", { logo: file(PNG.slice(0, 8)) }, NO_SIZE],
    ["a JPEG with no size", { logo: file([0xff, 0xd8, 0xff, 0xe0]) }, NO_SIZE],
    ["no first day", { startsOn: undefined }, "Choose the first day."],
    ["no last day", { endsOn: "" }, "Choose the last day."],
    ["a day that does not exist", { startsOn: "2026-02-30" }, "Choose the first day."],
    ["a date with a time", { endsOn: "2026-12-31T00:00" }, "Choose the last day."],
    [
      "a last day before the first",
      { startsOn: "2026-12-02", endsOn: "2026-12-01" },
      "The last day cannot be before the first.",
    ],
    ["no choice of where", { where: undefined }, "Choose where the sponsor appears."],
    ["chosen states with none chosen", { where: "states" }, "Choose at least one state."],
    ["an unknown state", { where: "states", states: ["FL", "ZZ"] }, "Choose states from the list."],
    ["a state in small letters", { where: "states", states: ["fl"] }, "Choose states from the list."],
  ])("refuses %s", async (_, fields, error) => {
    const put = vi.spyOn(storage, "putObject");

    expect(await saveSponsor(form(fields))).toEqual({ error });

    expect(await prisma.sponsor.count()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(put).not.toHaveBeenCalled();
  });

  it("refuses something that is not a form", async () => {
    const result = await saveSponsor({ name: "Acme" } as unknown as FormData);

    expect(result.error).toBeDefined();
    expect(await prisma.sponsor.count()).toBe(0);
  });

  it("saves nothing when the logo cannot be stored", async () => {
    vi.spyOn(storage, "putObject").mockRejectedValueOnce(new Error("storage is down"));

    expect(await saveSponsor(form())).toEqual({
      error: "The logo could not be uploaded. Try again.",
    });
    expect(await prisma.sponsor.count()).toBe(0);
    expect(await entries()).toEqual([]);
  });
});

describe("editing a sponsor", () => {
  it("keeps the logo when none is chosen, and logs it", async () => {
    const before = await sponsor({ enabled: false });
    const fields = { id: before.id, name: "New name", where: "states", states: ["TX"] };

    expect(await saveSponsor(form({ ...fields, logo: new File([], "") }))).toEqual({});

    expect(await only()).toMatchObject({
      id: before.id,
      name: "New name",
      states: ["TX"],
      logoId: before.logoId,
      logoKey: before.logoKey,
      enabled: false,
      createdAt: before.createdAt,
    });
    expect((await entries())[0]).toMatchObject({
      organizationId: null,
      action: "sponsor.update",
      targetType: "Sponsor",
      targetId: before.id,
      metadata: { name: "New name", states: ["TX"] },
    });
  });

  it("gives a new logo a new id", async () => {
    const before = await sponsor();

    expect(await saveSponsor(form({ id: before.id }))).toEqual({});

    const after = await only();
    expect(after.logoId).not.toBe(before.logoId);
    expect(after.logoKey).toBe(`platform/sponsors/${after.logoId}.png`);
    expect(await storage.headObject(after.logoKey)).not.toBeNull();
  });

  it("refuses a sponsor that is not there, storing nothing", async () => {
    const put = vi.spyOn(storage, "putObject");

    expect(await saveSponsor(form({ id: "nobody" }))).toEqual({
      error: "That sponsor no longer exists.",
    });
    expect(await prisma.sponsor.count()).toBe(0);
    expect(put).not.toHaveBeenCalled();
  });

  it("switches it off and on, logging both", async () => {
    const { id } = await sponsor();

    expect(await setSponsorEnabled(id, false)).toEqual({});
    expect((await only()).enabled).toBe(false);
    expect(await setSponsorEnabled(id, true)).toEqual({});
    expect((await only()).enabled).toBe(true);

    const logged = await entries();
    expect(logged.map((e) => [e.action, e.targetId, e.metadata, e.organizationId])).toEqual([
      ["sponsor.update", id, { enabled: false }, null],
      ["sponsor.update", id, { enabled: true }, null],
    ]);
  });

  it.each<[unknown, unknown]>([
    ["nobody", false],
    [undefined, false],
    [{ not: "x" }, false],
    ["id", "false"],
  ])("refuses to switch %j to %j", async (id, enabled) => {
    const before = await sponsor();

    const result = await setSponsorEnabled(
      (id === "id" ? before.id : id) as string,
      enabled as boolean,
    );

    expect(result.error).toBeDefined();
    expect((await only()).enabled).toBe(true);
    expect(await entries()).toEqual([]);
  });
});

describe("listSponsors", () => {
  it("lists every sponsor, oldest first", async () => {
    await sponsor({ name: "Second", createdAt: day("2026-02-01") });
    await sponsor({ name: "First", createdAt: day("2026-01-01"), enabled: false });

    expect((await listSponsors()).map((s) => [s.name, s.enabled])).toEqual([
      ["First", false],
      ["Second", true],
    ]);
  });
});

describe("activeSponsors", () => {
  const names = async (state: string | null, date: string) =>
    (await activeSponsors(state, date)).map((s) => s.name);

  beforeEach(async () => {
    signedIn = false;
    await sponsor({ name: "Everywhere", createdAt: day("2026-01-02") });
    await sponsor({ name: "Florida", states: ["FL", "GA"], createdAt: day("2026-01-01") });
    await sponsor({ name: "Texas", states: ["TX"] });
    await sponsor({ name: "Off", enabled: false });
    await sponsor({ name: "Ended", startsOn: day("2026-11-01"), endsOn: day("2026-12-27") });
    await sponsor({ name: "Later", startsOn: day("2026-12-29") });
    await sponsor({
      name: "Today only",
      startsOn: day("2026-12-28"),
      endsOn: day("2026-12-28"),
      createdAt: day("2026-01-03"),
    });
  });

  it("gives a state its own and the everywhere ones that run that day, oldest first", async () => {
    expect(await names("FL", "2026-12-28")).toEqual(["Florida", "Everywhere", "Today only"]);
  });

  it("counts the first and the last day", async () => {
    expect(await names("FL", "2026-12-01")).toContain("Everywhere");
    expect(await names("FL", "2026-12-31")).toContain("Everywhere");
    expect(await names("FL", "2026-12-27")).toContain("Ended");
    expect(await names("FL", "2026-12-29")).toContain("Later");
  });

  it("leaves out days outside the run", async () => {
    expect(await names("FL", "2026-11-30")).toEqual(["Ended"]);
    expect(await names("FL", "2027-01-01")).toEqual([]);
  });

  it("gives a screen with no state only the everywhere ones", async () => {
    expect(await names(null, "2026-12-28")).toEqual(["Everywhere", "Today only"]);
  });

  it("reads a state however it is written", async () => {
    expect(await names(" fl ", "2026-12-28")).toContain("Florida");
  });

  it("gives what a screen needs to show the logo", async () => {
    const [first] = await activeSponsors("TX", "2026-12-28");

    expect(Object.keys(first).sort()).toEqual(["id", "logoId", "logoKey", "name"]);
  });
});

describe("sponsorCounts", () => {
  /** The date `n` days before today, as a date column holds it. */
  const ago = (n: number) =>
    day(new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const dateAgo = (n: number) => ago(n).toISOString().slice(0, 10);

  async function aired(sponsorId: string, daysAgo: number, times = 1) {
    await prisma.sponsorPlay.createMany({
      data: Array.from({ length: times }, () => ({
        id: randomUUID(),
        sponsorId,
        screenId: "screen-1",
        day: ago(daysAgo),
        airedAt: ago(daysAgo),
        durationSeconds: 15,
      })),
    });
  }

  it("counts per sponsor and day, newest day first", async () => {
    const acme = await sponsor({ name: "Acme" });
    const bank = await sponsor({ name: "Bank" });
    await aired(acme.id, 0, 3);
    await aired(acme.id, 2, 1);
    await aired(bank.id, 0, 2);

    const counts = await sponsorCounts();

    expect(counts.filter((c) => c.sponsorId === acme.id)).toEqual([
      { sponsorId: acme.id, day: dateAgo(0), count: 3 },
      { sponsorId: acme.id, day: dateAgo(2), count: 1 },
    ]);
    expect(counts.filter((c) => c.sponsorId === bank.id)).toEqual([
      { sponsorId: bank.id, day: dateAgo(0), count: 2 },
    ]);
    expect(counts).toHaveLength(3);
  });

  it("covers today and the 29 days before it, or as many days as asked", async () => {
    const { id } = await sponsor();
    await aired(id, 0);
    await aired(id, 29);
    await aired(id, 30);

    expect((await sponsorCounts()).map((c) => c.day)).toEqual([dateAgo(0), dateAgo(29)]);
    expect((await sponsorCounts(1)).map((c) => c.day)).toEqual([dateAgo(0)]);
    expect(await sponsorCounts(31)).toHaveLength(3);
  });

  it("is empty with nothing aired", async () => {
    await sponsor();

    expect(await sponsorCounts()).toEqual([]);
  });
});
