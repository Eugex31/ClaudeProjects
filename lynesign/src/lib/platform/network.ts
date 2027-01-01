/**
 * The network campaigns: ads LyneSign runs across its customers' screens. Every
 * export calls `requirePlatform` before it touches anything. Their arguments
 * arrive through server actions, so none is trusted to have its declared type.
 * The showings counted here are written by the player events route.
 */

import { randomUUID } from "node:crypto";
import type { MediaKind } from "@prisma/client";
import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { logger } from "@/lib/logging";
import { imageSize } from "@/lib/media/image-size";
import { readObject, storage } from "@/lib/storage";
import {
  adFileError,
  campaignSchema,
  MAX_PICTURE_PIXELS,
  VIDEO_TYPE,
  WRONG_TYPE,
  type CampaignInput,
} from "@/lib/validation/network";

const NOT_FOUND = "That campaign no longer exists.";
const NOT_UPLOADED = "The upload is not there. Try again.";
const CHECK = "Check the campaign's details.";

/** The files taken, each known by the bytes at `at`, whatever it was called. */
const FILE_TYPES = [
  { kind: "IMAGE", contentType: "image/png", ext: "png", at: 0, head: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { kind: "IMAGE", contentType: "image/jpeg", ext: "jpg", at: 0, head: [0xff, 0xd8, 0xff] },
  // "ftyp", after the box's length.
  { kind: "VIDEO", contentType: VIDEO_TYPE, ext: "mp4", at: 4, head: [0x66, 0x74, 0x79, 0x70] },
] as const;

const newId = () => randomUUID().replaceAll("-", "");

export type CampaignRow = {
  id: string;
  name: string;
  advertiser: string;
  kind: MediaKind;
  mediaKey: string;
  startsOn: Date;
  endsOn: Date;
  allCustomers: boolean;
  organizationIds: string[];
  states: string[];
  enabled: boolean;
  everyMinutes: number;
  /** How many times it has been on a screen, in the 400 days kept. */
  shown: number;
};

/** Every campaign not deleted, newest first. */
export async function listCampaigns(): Promise<CampaignRow[]> {
  await requirePlatform("network.manage");
  const [campaigns, counts] = await Promise.all([
    prisma.networkCampaign.findMany({
      where: { archivedAt: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        name: true,
        advertiser: true,
        kind: true,
        mediaKey: true,
        startsOn: true,
        endsOn: true,
        allCustomers: true,
        organizationIds: true,
        states: true,
        enabled: true,
        everyMinutes: true,
      },
    }),
    prisma.networkPlay.groupBy({ by: ["campaignId"], _count: { _all: true } }),
  ]);
  const shown = new Map(counts.map((count) => [count.campaignId, count._count._all]));
  return campaigns.map((campaign) => ({ ...campaign, shown: shown.get(campaign.id) ?? 0 }));
}

/** The deleted campaigns whose showings are still kept, for their report. */
export async function listDeletedCampaignsShown(): Promise<
  { id: string; name: string; advertiser: string }[]
> {
  await requirePlatform("network.manage");
  const shown = await prisma.networkPlay.groupBy({ by: ["campaignId"] });
  return prisma.networkCampaign.findMany({
    where: { archivedAt: { not: null }, id: { in: shown.map((play) => play.campaignId) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, name: true, advertiser: true },
  });
}

/** The customers a campaign can be for. */
export async function listCustomers(): Promise<{ id: string; name: string }[]> {
  await requirePlatform("network.manage");
  return prisma.organization.findMany({
    where: { archivedAt: null },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

/** Where the browser puts a campaign's file, before the campaign is saved. */
export async function startAdUpload(
  sizeBytes: number,
  contentType: string,
): Promise<
  { key: string; upload: { url: string; headers: Record<string, string> } } | { error: string }
> {
  await requirePlatform("network.manage");
  if (typeof contentType !== "string") return { error: WRONG_TYPE };
  const refused = adFileError(sizeBytes, contentType);
  if (refused) return { error: refused };
  const key = `platform/network-uploads/${newId()}`;
  const { url, headers } = await storage.createUploadUrl(key, contentType, sizeBytes);
  return { key, upload: { url, headers } };
}

type Stored = { mediaId: string; mediaKey: string; kind: "IMAGE" | "VIDEO" };

/**
 * Copies an upload to a key of its own, which no upload link reaches, judged by
 * its own bytes; or says why it is refused.
 */
async function takeUpload(key: string): Promise<Stored | { error: string }> {
  const head = await storage.headObject(key);
  if (!head) return { error: NOT_UPLOADED };
  // The largest of either kind, checked before the file is read into memory.
  const tooBig = adFileError(head.sizeBytes, VIDEO_TYPE);
  if (tooBig) return { error: tooBig };
  const bytes = await readObject(key);
  if (!bytes) return { error: NOT_UPLOADED };

  const type = FILE_TYPES.find((t) => t.head.every((byte, i) => bytes[t.at + i] === byte));
  if (!type) return { error: WRONG_TYPE };
  const refused = adFileError(bytes.length, type.contentType);
  if (refused) return { error: refused };
  if (type.kind === "IMAGE") {
    const size = imageSize(bytes);
    if (!size) {
      return { error: "The picture's size could not be read. Save it again as a PNG or JPEG." };
    }
    if (Math.max(size.width, size.height) > MAX_PICTURE_PIXELS) {
      return { error: `A picture must be ${MAX_PICTURE_PIXELS} pixels or smaller on each side.` };
    }
  }

  const mediaId = newId();
  const mediaKey = `platform/network/${mediaId}.${type.ext}`;
  await storage.putObject(mediaKey, bytes, type.contentType);
  return { mediaId, mediaKey, kind: type.kind };
}

/** A file left behind costs space and nothing else, so it never fails a request. */
async function discard(key: string): Promise<void> {
  try {
    await storage.deleteObject(key);
  } catch (err) {
    logger.error({ err, key }, "network campaign file not deleted");
  }
}

/**
 * Adds a campaign, or with an `id` saves over one. `uploadKey` names a file put
 * there after `startAdUpload`: needed when new, the old file kept without it. The
 * upload is removed, whether the campaign is saved or refused.
 */
export async function saveCampaign(input: CampaignInput): Promise<{ error?: string }> {
  const caller = await requirePlatform("network.manage");
  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? CHECK };
  const { uploadKey } = parsed.data;
  try {
    return await save(caller.id, parsed.data);
  } finally {
    if (uploadKey) await discard(uploadKey);
  }
}

async function save(
  actorId: string,
  data: ReturnType<typeof campaignSchema.parse>,
): Promise<{ error?: string }> {
  const { id, uploadKey, name, advertiser, startsOn, endsOn, everyMinutes } = data;
  const allCustomers = data.who === "all";
  const organizationIds = allCustomers ? [] : [...new Set(data.organizationIds)];
  const states = data.where === "states" ? [...new Set(data.states)] : [];

  const before =
    id === undefined
      ? null
      : await prisma.networkCampaign.findUnique({
          where: { id, archivedAt: null },
          select: { mediaKey: true },
        });
  if (id !== undefined && !before) return { error: NOT_FOUND };
  if (!before && !uploadKey) return { error: "Choose a picture or video." };
  if (!allCustomers) {
    const found = await prisma.organization.count({ where: { id: { in: organizationIds } } });
    if (found !== organizationIds.length) return { error: "Choose customers from the list." };
  }

  let file: Stored | undefined;
  if (uploadKey) {
    const taken = await takeUpload(uploadKey);
    if ("error" in taken) return taken;
    file = taken;
  }

  const details = {
    name,
    advertiser,
    startsOn: new Date(`${startsOn}T00:00:00Z`),
    endsOn: new Date(`${endsOn}T00:00:00Z`),
    allCustomers,
    organizationIds,
    states,
    everyMinutes,
  };
  const saved = await prisma.$transaction(async (tx) => {
    let targetId = id;
    if (targetId === undefined) {
      targetId = (await tx.networkCampaign.create({ data: { ...details, ...file! } })).id;
    } else {
      // It can have been deleted while the new file was being taken.
      const { count } = await tx.networkCampaign.updateMany({
        where: { id: targetId, archivedAt: null },
        data: { ...details, ...file },
      });
      if (count === 0) return false;
    }
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId,
        action: id === undefined ? "network.create" : "network.update",
        targetType: "NetworkCampaign",
        targetId,
        metadata: {
          name,
          advertiser,
          startsOn,
          endsOn,
          allCustomers,
          organizationIds,
          states,
          everyMinutes,
          ...(file && { mediaId: file.mediaId }),
        },
      },
    });
    return true;
  });
  if (!saved) {
    if (file) await discard(file.mediaKey);
    return { error: NOT_FOUND };
  }
  if (file && before) await discard(before.mediaKey);
  return {};
}

export async function setCampaignEnabled(
  id: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("network.manage");
  // Prisma drops an `undefined` filter, so an unchecked id could match anyone.
  if (typeof id !== "string") return { error: NOT_FOUND };
  if (typeof enabled !== "boolean") return { error: "Choose on or off." };

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.networkCampaign.updateMany({
      where: { id, archivedAt: null },
      data: { enabled },
    });
    if (count === 0) return { error: NOT_FOUND };
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId: caller.id,
        action: "network.update",
        targetType: "NetworkCampaign",
        targetId: id,
        metadata: { enabled },
      },
    });
    return {};
  });
}

/**
 * Takes a campaign off the page and the screens and removes its file. Its row and
 * showings stay, so the export can still report it.
 */
export async function deleteCampaign(id: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("network.manage");
  if (typeof id !== "string") return { error: NOT_FOUND };

  const gone = await prisma.$transaction(async (tx) => {
    // Counted, so that of two deletes at once only one goes on. It also holds the
    // row, so the file read next is the one no save can still replace.
    const { count } = await tx.networkCampaign.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) return null;
    const campaign = await tx.networkCampaign.findUniqueOrThrow({
      where: { id },
      select: { name: true, advertiser: true, mediaKey: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId: caller.id,
        action: "network.delete",
        targetType: "NetworkCampaign",
        targetId: id,
        metadata: { name: campaign.name, advertiser: campaign.advertiser },
      },
    });
    return campaign;
  });
  if (!gone) return { error: NOT_FOUND };
  await discard(gone.mediaKey);
  return {};
}
