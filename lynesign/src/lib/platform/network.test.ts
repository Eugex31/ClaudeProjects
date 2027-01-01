/**
 * Network campaigns: only an Owner or a Manager changes them, a file is judged by
 * its own bytes, and every input is hostile.
 */

import { randomUUID } from "node:crypto";
import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import {
  deleteCampaign,
  listCampaigns,
  listCustomers,
  listDeletedCampaignsShown,
  saveCampaign,
  setCampaignEnabled,
  startAdUpload,
} from "@/lib/platform/network";
import { storage } from "@/lib/storage";
import type { CampaignInput } from "@/lib/validation/network";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { pngHeader } from "@/test/helpers/images";
import { networkCampaign } from "@/test/helpers/network";
import { makeOrg } from "@/test/helpers/orgs";

let platformRole: PlatformRole | null = "OWNER";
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

beforeEach(async () => {
  platformRole = "OWNER";
  await resetDb();
  await seedPlans();
});

/** "....ftypisom", as an MP4 begins. */
const MP4 = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];

/** Puts a file where the browser would have, and answers its key. */
async function upload(head: number[], contentType = "image/png") {
  const bytes = new Uint8Array(64);
  bytes.set(head.slice(0, 64));
  const started = await startAdUpload(bytes.length, contentType);
  if ("error" in started) throw new Error(started.error);
  await storage.putObject(started.key, bytes, contentType);
  return started.key;
}

/** The form, with anything at all over it: a server action is sent what it is sent. */
const fields = (over: Record<string, unknown> = {}) =>
  ({
    name: "Vote",
    advertiser: "Friends of Pat",
    startsOn: "2026-10-01",
    endsOn: "2026-11-03",
    who: "all",
    organizationIds: [],
    where: "everywhere",
    states: [],
    everyMinutes: 10,
    ...over,
  }) as CampaignInput;

const only = async () => {
  const rows = await prisma.networkCampaign.findMany();
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe("who may", () => {
  it.each(["SUPPORT", null] as const)("is not %s", async (role) => {
    platformRole = role;
    for (const call of [
      () => listCampaigns(),
      () => listCustomers(),
      () => startAdUpload(10, "image/png"),
      () => saveCampaign(fields()),
      () => setCampaignEnabled("x", false),
      () => deleteCampaign("x"),
    ]) {
      await expect(call()).rejects.toThrow("NOT_FOUND");
    }
  });
});

describe("startAdUpload", () => {
  it.each([
    [10, "text/html"],
    [0, "image/png"],
    [11 * 1024 * 1024, "image/png"],
    [101 * 1024 * 1024, "video/mp4"],
  ])("refuses %i bytes of %s", async (size, type) => {
    expect(await startAdUpload(size, type)).toEqual({ error: expect.any(String) });
  });
});

describe("saveCampaign", () => {
  it("adds a picture campaign, moving the upload to a key of its own, and records it", async () => {
    const uploadKey = await upload(pngHeader(1920, 1080));

    expect(await saveCampaign(fields({ uploadKey }))).toEqual({});

    const row = await only();
    expect(row).toMatchObject({
      name: "Vote",
      advertiser: "Friends of Pat",
      kind: "IMAGE",
      mediaKey: `platform/network/${row.mediaId}.png`,
      startsOn: new Date("2026-10-01T00:00:00Z"),
      endsOn: new Date("2026-11-03T00:00:00Z"),
      allCustomers: true,
      organizationIds: [],
      states: [],
      enabled: true,
      everyMinutes: 10,
    });
    expect(await storage.headObject(row.mediaKey)).not.toBeNull();
    expect(await storage.headObject(uploadKey)).toBeNull();
    expect(await prisma.auditLog.findMany({ where: { action: "network.create" } })).toHaveLength(1);
  });

  it("adds a video to chosen customers in chosen states", async () => {
    const { org } = await makeOrg();
    const uploadKey = await upload(MP4, "video/mp4");

    expect(
      await saveCampaign(
        fields({
          uploadKey,
          who: "chosen",
          organizationIds: [org.id, org.id],
          where: "states",
          states: ["TX"],
        }),
      ),
    ).toEqual({});

    expect(await only()).toMatchObject({
      kind: "VIDEO",
      allCustomers: false,
      organizationIds: [org.id],
      states: ["TX"],
    });
  });

  it.each([
    ["a text file", [...Buffer.from("<html></html>")]],
    ["a picture too large to decode", pngHeader(5000, 10)],
  ])("refuses %s and keeps nothing", async (_, head) => {
    const uploadKey = await upload(head);

    expect(await saveCampaign(fields({ uploadKey }))).toEqual({ error: expect.any(String) });

    expect(await prisma.networkCampaign.count()).toBe(0);
    expect(await storage.headObject(uploadKey)).toBeNull();
  });

  it.each([
    ["no name", { name: " " }],
    ["no advertiser", { advertiser: "" }],
    ["a last day before the first", { endsOn: "2026-09-01" }],
    ["no customer chosen", { who: "chosen" }],
    ["a customer there is not", { who: "chosen", organizationIds: ["nobody"] }],
    ["no state chosen", { where: "states" }],
    ["a state there is not", { where: "states", states: ["ZZ"] }],
    ["no minutes", { everyMinutes: undefined }],
    ["every 0 minutes", { everyMinutes: 0 }],
    ["every 241 minutes", { everyMinutes: 241 }],
    ["part of a minute", { everyMinutes: 1.5 }],
    ["no file", {}],
    ["a key that is no upload", { uploadKey: "platform/sponsors/x.png" }],
    ["an upload that never arrived", { uploadKey: `platform/network-uploads/${"0".repeat(32)}` }],
    ["a campaign that is gone", { id: "gone" }],
    ["an id that is no text", { id: { not: "x" } }],
  ])("refuses %s", async (_, over) => {
    expect(await saveCampaign(fields(over))).toEqual({ error: expect.any(String) });
    expect(await prisma.networkCampaign.count()).toBe(0);
  });

  it("edits without a new file, and replaces the file when there is one", async () => {
    await saveCampaign(fields({ uploadKey: await upload(pngHeader(8, 8)) }));
    const first = await only();

    expect(await saveCampaign(fields({ id: first.id, name: "Vote early" }))).toEqual({});
    expect(await only()).toMatchObject({ name: "Vote early", mediaId: first.mediaId });

    await saveCampaign(fields({ id: first.id, uploadKey: await upload(MP4, "video/mp4") }));
    const second = await only();
    expect(second.mediaId).not.toBe(first.mediaId);
    expect(second.kind).toBe("VIDEO");
    expect(await storage.headObject(first.mediaKey)).toBeNull();
  });
});

describe("setCampaignEnabled", () => {
  it("switches a campaign off and on", async () => {
    const campaign = await networkCampaign();

    expect(await setCampaignEnabled(campaign.id, false)).toEqual({});
    expect(await only()).toMatchObject({ enabled: false });
    expect(await setCampaignEnabled(randomUUID(), false)).toEqual({ error: expect.any(String) });
  });
});

describe("deleteCampaign", () => {
  /** A saved campaign with its file in storage and one showing. */
  async function shown() {
    await saveCampaign(fields({ uploadKey: await upload(pngHeader(8, 8)) }));
    const campaign = await only();
    await prisma.networkPlay.create({
      data: {
        id: randomUUID(),
        campaignId: campaign.id,
        screenId: "s",
        customer: "Acme",
        location: "Main",
        screen: "Front",
        day: new Date("2026-10-01T00:00:00Z"),
        airedAt: new Date("2026-10-01T12:00:00Z"),
        durationSeconds: 15,
      },
    });
    return campaign;
  }

  it("takes it off the list, removes its file, keeps its showings and records it", async () => {
    const campaign = await shown();

    expect(await deleteCampaign(campaign.id)).toEqual({});

    expect(await listCampaigns()).toEqual([]);
    expect(await storage.headObject(campaign.mediaKey)).toBeNull();
    expect(await prisma.networkPlay.count({ where: { campaignId: campaign.id } })).toBe(1);
    expect(await only()).toMatchObject({ archivedAt: expect.any(Date) });
    expect(await prisma.auditLog.findMany({ where: { action: "network.delete" } })).toHaveLength(1);
  });

  it("leaves a deleted campaign deleted", async () => {
    const campaign = await shown();
    await deleteCampaign(campaign.id);
    const gone = { error: expect.any(String) };

    expect(await deleteCampaign(campaign.id)).toEqual(gone);
    expect(await setCampaignEnabled(campaign.id, true)).toEqual(gone);
    expect(await saveCampaign(fields({ id: campaign.id }))).toEqual(gone);
    expect(await prisma.auditLog.count({ where: { action: "network.delete" } })).toBe(1);
  });

  it("refuses an edit of a campaign deleted while its new file was being taken", async () => {
    const campaign = await shown();
    const uploadKey = await upload(MP4, "video/mp4");
    const put = storage.putObject.bind(storage);
    let kept = "";
    const spy = vi.spyOn(storage, "putObject").mockImplementation(async (key, bytes, type) => {
      await put(key, bytes, type);
      kept = key;
      await deleteCampaign(campaign.id);
    });

    const answer = await saveCampaign(fields({ id: campaign.id, uploadKey })).finally(() =>
      spy.mockRestore(),
    );

    expect(answer).toEqual({ error: "That campaign no longer exists." });
    expect(await storage.headObject(kept)).toBeNull();
    expect(await only()).toMatchObject({ mediaId: campaign.mediaId });
    expect(await prisma.auditLog.count({ where: { action: "network.update" } })).toBe(0);
  });

  it.each([["gone"], [undefined], [{ not: "x" }]])("refuses the id %j", async (id) => {
    const campaign = await networkCampaign();

    expect(await deleteCampaign(id as string)).toEqual({ error: expect.any(String) });
    expect(await only()).toMatchObject({ id: campaign.id, archivedAt: null });
  });
});

describe("listCampaigns and listCustomers", () => {
  it("counts each campaign's showings, newest campaign first", async () => {
    const older = await networkCampaign({ name: "Older" });
    const newer = await networkCampaign({ name: "Newer" });
    await prisma.networkPlay.createMany({
      data: ["a", "b"].map((id) => ({
        id,
        campaignId: older.id,
        screenId: "s",
        customer: "Acme",
        location: "Main",
        screen: "Front",
        day: new Date("2026-10-01T00:00:00Z"),
        airedAt: new Date("2026-10-01T12:00:00Z"),
        durationSeconds: 15,
      })),
    });

    expect((await listCampaigns()).map((c) => [c.id, c.shown])).toEqual([
      [newer.id, 0],
      [older.id, 2],
    ]);
  });

  it("lists the customers to choose from, by name, without removed ones", async () => {
    const { org } = await makeOrg();
    const gone = await makeOrg();
    await prisma.organization.update({
      where: { id: gone.org.id },
      data: { archivedAt: new Date() },
    });

    expect(await listCustomers()).toEqual([{ id: org.id, name: org.name }]);
  });
});

describe("listDeletedCampaignsShown", () => {
  it("lists the deleted campaigns that have showings to report, and no others", async () => {
    const live = await networkCampaign({ name: "Live" });
    const shown = await networkCampaign({ name: "Shown", archivedAt: new Date() });
    await networkCampaign({ name: "Never shown", archivedAt: new Date() });
    for (const campaignId of [live.id, shown.id]) {
      await prisma.networkPlay.create({
        data: {
          id: randomUUID(),
          campaignId,
          screenId: "screen",
          customer: "Acme",
          location: "Lobby",
          screen: "Front",
          day: new Date("2026-09-02"),
          airedAt: new Date("2026-09-02T15:00:00Z"),
          durationSeconds: 15,
        },
      });
    }

    expect(await listDeletedCampaignsShown()).toEqual([
      { id: shown.id, name: "Shown", advertiser: "Friends of Pat" },
    ]);
  });

  it("is not for Support", async () => {
    platformRole = "SUPPORT";

    await expect(listDeletedCampaignsShown()).rejects.toThrow("NOT_FOUND");
  });
});
