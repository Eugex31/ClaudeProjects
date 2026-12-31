/**
 * The TVs LyneSign owns: everyone on the team reads them, only an Owner or a
 * Manager adds or edits one, a Pi has at most one, and every input is hostile.
 */

import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { prisma } from "@/lib/db/root";
import { listTvs, saveTv } from "@/lib/platform/tvs";

let signedIn = true;
let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "admin-tv", email: "admin@x.test", platformRole } } : null,
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const form = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  const all = {
    make: "Samsung",
    model: "QM43C",
    sizeInches: "43",
    serial: "SN1",
    notes: "",
    deviceId: "",
    ...fields,
  };
  for (const [name, value] of Object.entries(all)) data.set(name, value);
  return data;
};

const entries = () =>
  prisma.auditLog.findMany({
    where: { actorId: "admin-tv" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

let serials = 0;
function pi(data: { retiredAt?: Date; tag?: string } = {}) {
  serials += 1;
  return prisma.device.create({ data: { serial: `tv-pi-${serials}-${Date.now()}`, ...data } });
}

const only = () => prisma.tv.findFirstOrThrow();

beforeEach(async () => {
  signedIn = true;
  platformRole = "OWNER";
  await prisma.tv.deleteMany();
  await prisma.device.deleteMany();
  await prisma.auditLog.deleteMany({ where: { actorId: "admin-tv" } });
});

describe("who may see and change TVs", () => {
  it.each(["SUPPORT", null] as const)("does not let %s save", async (role) => {
    platformRole = role;
    await expect(saveTv(form())).rejects.toThrow("NOT_FOUND");
    expect(await prisma.tv.count()).toBe(0);
  });

  it("lets a Manager save", async () => {
    platformRole = "MANAGER";
    expect(await saveTv(form())).toEqual({});
  });

  it("lets Support list", async () => {
    platformRole = "SUPPORT";
    await expect(listTvs()).resolves.toEqual([]);
  });

  it("lists nothing for a customer or someone signed out", async () => {
    platformRole = null;
    await expect(listTvs()).rejects.toThrow("NOT_FOUND");
    signedIn = false;
    await expect(listTvs()).rejects.toThrow("REDIRECT:/login");
    await expect(saveTv(form())).rejects.toThrow("REDIRECT:/login");
  });
});

describe("saveTv", () => {
  it("adds a TV with no Pi and records it", async () => {
    expect(await saveTv(form({ make: "  LG ", serial: "", sizeInches: "" }))).toEqual({});

    const tv = await only();
    expect(tv).toMatchObject({
      make: "LG",
      model: "QM43C",
      sizeInches: null,
      serial: null,
      notes: null,
      deviceId: null,
    });
    expect(await entries()).toEqual([
      expect.objectContaining({
        organizationId: null,
        actorType: "USER",
        action: "tv.create",
        targetType: "Tv",
        targetId: tv.id,
        metadata: {
          make: "LG",
          model: "QM43C",
          sizeInches: null,
          serial: null,
          notes: null,
          deviceId: null,
        },
      }),
    ]);
  });

  it("edits a TV, links it to a Pi and unlinks it again", async () => {
    await saveTv(form());
    const { id } = await only();
    const device = await pi();

    expect(await saveTv(form({ id, sizeInches: "55", notes: "Bent", deviceId: device.id }))).toEqual(
      {},
    );
    expect(await only()).toMatchObject({ id, sizeInches: 55, notes: "Bent", deviceId: device.id });
    expect((await entries()).at(-1)).toMatchObject({
      action: "tv.update",
      targetId: id,
      metadata: expect.objectContaining({ deviceId: device.id }),
    });

    expect(await saveTv(form({ id }))).toEqual({});
    expect((await only()).deviceId).toBeNull();
  });

  it("gives a Pi one TV at most", async () => {
    const device = await pi();
    await saveTv(form({ deviceId: device.id }));

    expect(await saveTv(form({ serial: "SN2", deviceId: device.id }))).toEqual({
      error: "That Pi already has another TV.",
    });
    expect(await prisma.tv.count()).toBe(1);
    expect(await entries()).toHaveLength(1);
  });

  it("links no retired or missing Pi, but keeps a link the Pi was retired with", async () => {
    const retired = await pi({ retiredAt: new Date() });
    for (const deviceId of [retired.id, "missing"]) {
      expect(await saveTv(form({ deviceId }))).toEqual({
        error: "Choose a Pi that is in service.",
      });
    }
    expect(await prisma.tv.count()).toBe(0);

    await prisma.tv.create({ data: { make: "A", model: "B", deviceId: retired.id } });
    const { id } = await only();
    expect(await saveTv(form({ id, deviceId: retired.id }))).toEqual({});
  });

  it.each([
    ["no make", { make: " " }, "Enter the TV's make."],
    ["no model", { model: "" }, "Enter the TV's model."],
    ["a size of nothing", { sizeInches: "0" }, "Enter the size in whole inches, 1 to 200."],
    ["half an inch", { sizeInches: "43.5" }, "Enter the size in whole inches, 1 to 200."],
    ["words for a size", { sizeInches: "big" }, "Enter the size in whole inches, 1 to 200."],
    ["long notes", { notes: "x".repeat(2001) }, "Notes can be 2000 characters at most."],
  ])("refuses %s", async (_label, fields, error) => {
    expect(await saveTv(form(fields))).toEqual({ error });
    expect(await prisma.tv.count()).toBe(0);
  });

  it("refuses what is not a form, and an id that is gone", async () => {
    expect(await saveTv({} as never)).toHaveProperty("error");
    expect(await saveTv(form({ id: "missing" }))).toEqual({ error: "That TV no longer exists." });
    expect(await prisma.tv.count()).toBe(0);
  });
});

describe("listTvs", () => {
  it("answers each TV with the Pi it is with", async () => {
    const device = await pi({ tag: "LS-1" });
    await saveTv(form({ make: "Zed" }));
    await saveTv(form({ make: "Acme", serial: "SN2", deviceId: device.id }));

    const tvs = await listTvs();

    expect(tvs.map((tv) => tv.make)).toEqual(["Acme", "Zed"]);
    expect(tvs[0]).toEqual({
      id: expect.any(String),
      make: "Acme",
      model: "QM43C",
      sizeInches: 43,
      serial: "SN2",
      notes: null,
      deviceId: device.id,
      device: { serial: device.serial, tag: "LS-1" },
    });
    expect(tvs[1]).toMatchObject({ deviceId: null, device: null });
  });
});
