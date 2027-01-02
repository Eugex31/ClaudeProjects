/**
 * Sponsors and break settings: only an Owner or a Manager changes them, a banner
 * is judged by its own bytes, and every input is hostile.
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
  setWeatherBreaks,
  saveSponsor,
  setSponsorEnabled,
  sponsorCounts,
  startSponsorUpload,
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
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const gifHeader = (width: number, height: number) => [
  ...ascii("GIF89a"),
  width & 0xff,
  width >> 8,
  height & 0xff,
  height >> 8,
];
const GIF = gifHeader(8, 8);
// A box's length, then "ftyp".
const MP4 = [0, 0, 0, 24, ...ascii("ftypisom")];

const uploadKey = () => `platform/sponsor-uploads/${randomUUID().replaceAll("-", "")}`;

/** A file put in storage as the browser would: `head`, then zeros up to `size`. */
async function upload(head: number[], { size = 64, type = "image/png" } = {}): Promise<string> {
  const bytes = new Uint8Array(size);
  bytes.set(head.slice(0, size));
  const key = uploadKey();
  await storage.putObject(key, bytes, type);
  return key;
}

type Fields = Record<string, string | string[] | File | undefined>;

/** The sponsor form as the browser posts it. A field given as undefined is left out. */
function form(fields: Fields = {}): FormData {
  const all: Fields = {
    name: "Acme Coffee",
    startsOn: "2026-12-01",
    endsOn: "2026-12-31",
    where: "everywhere",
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

/** Saves the form with a picture just uploaded, unless the fields say otherwise. */
const add = async (fields: Fields = {}) =>
  saveSponsor(form({ uploadKey: await upload(PNG), ...fields }));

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
  ["startSponsorUpload", () => startSponsorUpload(64, "video/mp4")],
  ["saveSponsor", () => saveSponsor(form({ uploadKey: uploadKey() }))],
  ["setSponsorEnabled", () => setSponsorEnabled("s1", false)],
  ["saveBreakSettings", () => saveBreakSettings(5, 20)],
  ["setWeatherBreaks", () => setWeatherBreaks(false)],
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

    expect(await add()).toEqual({});
    expect(await saveBreakSettings(5, 20)).toEqual({});
    expect(await listSponsors()).toHaveLength(1);
  });
});

describe("break settings", () => {
  it("are 3 minutes and 15 seconds, with the weather on, until saved", async () => {
    signedIn = false;

    expect(await breakSettings()).toEqual({ everyMinutes: 3, seconds: 15, weather: true });
  });

  it("stop and start the weather, logging both and keeping the timing", async () => {
    await saveBreakSettings(5, 20);

    expect(await setWeatherBreaks(false)).toEqual({});
    expect(await breakSettings()).toEqual({ everyMinutes: 5, seconds: 20, weather: false });

    // Saving the timing leaves the weather stopped.
    await saveBreakSettings(10, 30);
    expect(await breakSettings()).toEqual({ everyMinutes: 10, seconds: 30, weather: false });

    expect(await setWeatherBreaks(true)).toEqual({});
    expect((await breakSettings()).weather).toBe(true);
    expect((await entries()).map((entry) => entry.action)).toEqual([
      "breaks.settings",
      "breaks.weather.off",
      "breaks.settings",
      "breaks.weather.on",
    ]);
  });

  it("stop the weather before any timing is saved", async () => {
    expect(await setWeatherBreaks(false)).toEqual({});

    expect(await breakSettings()).toEqual({ everyMinutes: 3, seconds: 15, weather: false });
  });

  it("take only on or off for the weather", async () => {
    expect(await setWeatherBreaks("no" as unknown as boolean)).toEqual({
      error: "Choose on or off.",
    });
    expect(await prisma.breakSettings.count()).toBe(0);
  });

  it("are saved over one row, with an audit entry each time", async () => {
    expect(await saveBreakSettings(5, 20)).toEqual({});
    expect(await saveBreakSettings(10, 30)).toEqual({});

    expect(await breakSettings()).toEqual({ everyMinutes: 10, seconds: 30, weather: true });
    expect(await prisma.breakSettings.findMany()).toEqual([
      { id: "platform", everyMinutes: 10, seconds: 30, weather: true },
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

describe("startSponsorUpload", () => {
  it("answers where to put the file", async () => {
    const started = await startSponsorUpload(64, "video/mp4");

    expect(started).toMatchObject({
      key: expect.stringMatching(/^platform\/sponsor-uploads\/[0-9a-f]{32}$/),
      upload: { url: expect.any(String), headers: expect.any(Object) },
    });
  });

  it("takes 20 MB", async () => {
    expect(await startSponsorUpload(20 * 1024 * 1024, "video/mp4")).toHaveProperty("key");
  });

  it.each([
    [20 * 1024 * 1024 + 1, "video/mp4", "The banner must be 20 MB or smaller."],
    [0, "image/gif", "The file is empty."],
    [1.5, "image/gif", "The file is empty."],
    [64, "image/svg+xml", "The banner must be an MP4 video or a GIF, PNG or JPEG picture."],
    [64, undefined, "The banner must be an MP4 video or a GIF, PNG or JPEG picture."],
  ])("refuses %s bytes of %s", async (size, type, error) => {
    expect(await startSponsorUpload(size, type as string)).toEqual({ error });
  });
});

describe("adding a sponsor", () => {
  it("stores it with its banner, removes the upload and logs it", async () => {
    const key = await upload(PNG);

    expect(await saveSponsor(form({ name: "  Acme Coffee  ", uploadKey: key }))).toEqual({});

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
    expect(await storage.headObject(key)).toBeNull();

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

  it.each([
    ["PNG", PNG, "png", "image/png"],
    ["JPEG", JPEG, "jpg", "image/jpeg"],
    ["GIF", GIF, "gif", "image/gif"],
    ["MP4", MP4, "mp4", "video/mp4"],
  ])("knows a %s by its first bytes, not its declared type", async (_, head, ext, type) => {
    const key = await upload(head, { type: "text/plain" });

    expect(await saveSponsor(form({ uploadKey: key }))).toEqual({});

    const saved = await only();
    expect(saved.logoKey).toBe(`platform/sponsors/${saved.logoId}.${ext}`);
    expect((await storage.headObject(saved.logoKey))?.contentType).toBe(type);
  });

  it.each([
    ["PNG", pngHeader(4000, 4000)],
    ["JPEG", jpegHeader(4000, 4000)],
    ["GIF", gifHeader(4000, 4000)],
  ])("takes a %s of 4000 pixels a side", async (_, head) => {
    expect(await add({ uploadKey: await upload(head) })).toEqual({});
  });

  it("gives every uploaded banner its own id", async () => {
    await add();
    await add();

    const ids = (await prisma.sponsor.findMany()).map((s) => s.logoId);
    expect(new Set(ids).size).toBe(2);
  });

  it("keeps the chosen states, once each", async () => {
    const states = ["FL", "GA", "FL"];

    expect(await add({ where: "states", states })).toEqual({});
    expect((await only()).states).toEqual(["FL", "GA"]);
  });

  it("ignores ticked states when it appears everywhere", async () => {
    expect(await add({ states: ["FL"] })).toEqual({});
    expect((await only()).states).toEqual([]);
  });

  it("may run for a single day", async () => {
    expect(await add({ endsOn: "2026-12-01" })).toEqual({});
  });

  const WRONG_TYPE = "The banner must be an MP4 video or a GIF, PNG or JPEG picture.";
  const TOO_LARGE = "A picture must be 4000 pixels or smaller on each side.";
  const NO_SIZE = "The picture's size could not be read. Save it again.";

  it.each<[string, number[], number | undefined, string]>([
    ["an SVG", ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'), undefined, WRONG_TYPE],
    ["text", ascii("hello"), undefined, WRONG_TYPE],
    ["half a PNG signature", PNG.slice(0, 4), 4, WRONG_TYPE],
    ["one byte over 20 MB", MP4, 20 * 1024 * 1024 + 1, "The banner must be 20 MB or smaller."],
    ["a PNG too wide", pngHeader(4001, 100), undefined, TOO_LARGE],
    ["a small file of a huge PNG", pngHeader(10_000, 10_000), undefined, TOO_LARGE],
    ["a JPEG too tall", jpegHeader(100, 4001), undefined, TOO_LARGE],
    ["a GIF too wide", gifHeader(4001, 100), undefined, TOO_LARGE],
    ["a PNG with no size", PNG.slice(0, 8), undefined, NO_SIZE],
    ["a JPEG with no size", [0xff, 0xd8, 0xff, 0xe0], undefined, NO_SIZE],
  ])("refuses %s, keeping nothing", async (_, head, size, error) => {
    const key = await upload(head, { size });
    const put = vi.spyOn(storage, "putObject");

    expect(await saveSponsor(form({ uploadKey: key }))).toEqual({ error });

    expect(await prisma.sponsor.count()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    expect(await storage.headObject(key)).toBeNull();
  });

  it.each<[string, Fields, string]>([
    ["no name", { name: undefined }, "Enter the sponsor's name."],
    ["a blank name", { name: "   " }, "Enter the sponsor's name."],
    ["a file for a name", { name: new File(["x"], "x") }, "Enter the sponsor's name."],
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
  ])("refuses %s, removing the upload", async (_, fields, error) => {
    const key = await upload(PNG);
    const put = vi.spyOn(storage, "putObject");

    expect(await saveSponsor(form({ uploadKey: key, ...fields }))).toEqual({ error });

    expect(await prisma.sponsor.count()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    expect(await storage.headObject(key)).toBeNull();
  });

  it.each<[string, Fields, string]>([
    ["no upload", {}, "Choose a banner."],
    ["an empty upload key", { uploadKey: "" }, "Choose a banner."],
    ["a key of something else", { uploadKey: "platform/sponsors/a.png" }, "The upload is not there. Try again."],
    ["a file for a key", { uploadKey: new File(["x"], "x") }, "The upload is not there. Try again."],
    ["a key nothing was put at", { uploadKey: uploadKey() }, "The upload is not there. Try again."],
  ])("refuses %s, touching no file", async (_, fields, error) => {
    const remove = vi.spyOn(storage, "deleteObject");

    expect(await saveSponsor(form(fields))).toEqual({ error });

    expect(await prisma.sponsor.count()).toBe(0);
    expect(remove.mock.calls.flat()).not.toContain("platform/sponsors/a.png");
  });

  it("refuses something that is not a form", async () => {
    const result = await saveSponsor({ name: "Acme" } as unknown as FormData);

    expect(result.error).toBeDefined();
    expect(await prisma.sponsor.count()).toBe(0);
  });

  it("saves nothing when the banner cannot be stored", async () => {
    const key = await upload(PNG);
    vi.spyOn(storage, "putObject").mockRejectedValueOnce(new Error("storage is down"));

    expect(await saveSponsor(form({ uploadKey: key }))).toEqual({
      error: "The banner could not be uploaded. Try again.",
    });
    expect(await prisma.sponsor.count()).toBe(0);
    expect(await entries()).toEqual([]);
  });
});

describe("editing a sponsor", () => {
  it("keeps the banner when none is uploaded, and logs it", async () => {
    const before = await sponsor({ enabled: false });
    const fields = { id: before.id, name: "New name", where: "states", states: ["TX"] };

    expect(await saveSponsor(form(fields))).toEqual({});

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

  it("gives a new banner a new id", async () => {
    const before = await sponsor();

    expect(await add({ id: before.id })).toEqual({});

    const after = await only();
    expect(after.logoId).not.toBe(before.logoId);
    expect(after.logoKey).toBe(`platform/sponsors/${after.logoId}.png`);
    expect(await storage.headObject(after.logoKey)).not.toBeNull();
  });

  it("refuses a sponsor that is not there, storing nothing", async () => {
    const key = await upload(PNG);
    const put = vi.spyOn(storage, "putObject");

    expect(await saveSponsor(form({ id: "nobody", uploadKey: key }))).toEqual({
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

    expect(Object.keys(first).sort()).toEqual(["endsOn", "id", "logoId", "logoKey", "name"]);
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
