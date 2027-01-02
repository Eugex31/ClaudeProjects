/**
 * The sponsors of the breaks and how often breaks happen, for the whole platform.
 * `breakSettings` and `activeSponsors` are read for a screen and check nothing.
 * Every other export calls `requirePlatform` before it touches the database.
 * Their arguments arrive through server actions, so none is trusted to have its
 * declared type. The breaks a sponsor was shown in are counted here and written
 * by the player events route. A sponsor's banner is kept in `logoId` and
 * `logoKey`, and the key ends in `.mp4` when it is a video.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { logger } from "@/lib/logging";
import { imageSize } from "@/lib/media/image-size";
import { readObject, storage } from "@/lib/storage";
import {
  BANNER_UPLOAD_KEY,
  bannerFileError,
  breakSettingsSchema,
  MAX_BANNER_PIXELS,
  sponsorSchema,
  WRONG_BANNER,
} from "@/lib/validation/breaks";

const DAY_MS = 24 * 60 * 60 * 1000;
const SETTINGS_ID = "platform";
const DEFAULT_SETTINGS = { everyMinutes: 3, seconds: 15, weather: true };

const NOT_FOUND = "That sponsor no longer exists.";
const NOT_UPLOADED = "The upload is not there. Try again.";

const newId = () => randomUUID().replaceAll("-", "");
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** The kinds of banner taken, each known by the bytes at `at`, whatever it was called. */
const BANNER_FILES = [
  { contentType: "image/png", ext: "png", at: 0, head: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { contentType: "image/jpeg", ext: "jpg", at: 0, head: [0xff, 0xd8, 0xff] },
  { contentType: "image/gif", ext: "gif", at: 0, head: ascii("GIF87a") },
  { contentType: "image/gif", ext: "gif", at: 0, head: ascii("GIF89a") },
  // "ftyp", after the box's length.
  { contentType: "video/mp4", ext: "mp4", at: 4, head: ascii("ftyp") },
];

/** A platform entry, attached to no organization. */
async function record(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: string,
  targetType: "Sponsor" | "BreakSettings",
  targetId: string,
  metadata: Prisma.InputJsonObject,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: null,
      actorType: "USER",
      actorId,
      action,
      targetType,
      targetId,
      metadata,
    },
  });
}

export async function breakSettings(): Promise<{
  everyMinutes: number;
  seconds: number;
  /** Whether screens show the weather forecast. */
  weather: boolean;
}> {
  const row = await prisma.breakSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { everyMinutes: true, seconds: true, weather: true },
  });
  return row ?? { ...DEFAULT_SETTINGS };
}

/**
 * The sponsors to show on `date` (yyyy-mm-dd, the first and last day included) on
 * a screen in `state`, oldest first. With no state, only those shown everywhere.
 */
export async function activeSponsors(
  state: string | null,
  date: string,
): Promise<{ id: string; name: string; logoId: string; logoKey: string; endsOn: Date }[]> {
  const day = new Date(`${date}T00:00:00Z`);
  const code = state?.trim().toUpperCase();
  return prisma.sponsor.findMany({
    where: {
      enabled: true,
      startsOn: { lte: day },
      endsOn: { gte: day },
      OR: [{ states: { isEmpty: true } }, ...(code ? [{ states: { has: code } }] : [])],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, logoId: true, logoKey: true, endsOn: true },
  });
}

/** Every sponsor, oldest first. */
export async function listSponsors(): Promise<
  {
    id: string;
    name: string;
    logoKey: string;
    startsOn: Date;
    endsOn: Date;
    states: string[];
    enabled: boolean;
  }[]
> {
  await requirePlatform("breaks.manage");
  return prisma.sponsor.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      logoKey: true,
      startsOn: true,
      endsOn: true,
      states: true,
      enabled: true,
    },
  });
}

/**
 * How many breaks showed each sponsor on each day (yyyy-mm-dd, where the screen
 * was) over the last `days` days, today included, newest day first. A day with
 * none has no entry. Today is read in UTC.
 */
export async function sponsorCounts(
  days = 30,
): Promise<{ sponsorId: string; day: string; count: number }[]> {
  await requirePlatform("breaks.manage");
  const since = new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  const rows = await prisma.sponsorPlay.groupBy({
    by: ["sponsorId", "day"],
    where: { day: { gte: new Date(`${since}T00:00:00Z`) } },
    _count: { _all: true },
    orderBy: [{ day: "desc" }, { sponsorId: "asc" }],
  });
  return rows.map(({ sponsorId, day, _count }) => ({
    sponsorId,
    day: day.toISOString().slice(0, 10),
    count: _count._all,
  }));
}

/** Where the browser puts a banner, before the sponsor is saved. */
export async function startSponsorUpload(
  sizeBytes: number,
  contentType: string,
): Promise<
  { key: string; upload: { url: string; headers: Record<string, string> } } | { error: string }
> {
  await requirePlatform("breaks.manage");
  const refused = bannerFileError(sizeBytes, contentType);
  if (refused) return { error: refused };
  const key = `platform/sponsor-uploads/${newId()}`;
  const { url, headers } = await storage.createUploadUrl(key, contentType, sizeBytes);
  return { key, upload: { url, headers } };
}

/**
 * Copies an upload to a key of its own, which no upload link reaches, judged by
 * its own bytes; or says why it is refused.
 */
async function takeBanner(
  key: string,
): Promise<{ error: string } | { logoId: string; logoKey: string }> {
  const head = await storage.headObject(key);
  if (!head) return { error: NOT_UPLOADED };
  // Checked before the file is read into memory.
  const tooBig = bannerFileError(head.sizeBytes, "video/mp4");
  if (tooBig) return { error: tooBig };
  const bytes = await readObject(key);
  if (!bytes) return { error: NOT_UPLOADED };

  const type = BANNER_FILES.find((t) => t.head.every((byte, i) => bytes[t.at + i] === byte));
  if (!type) return { error: WRONG_BANNER };
  const refused = bannerFileError(bytes.length, type.contentType);
  if (refused) return { error: refused };
  if (type.contentType !== "video/mp4") {
    const size = imageSize(bytes);
    if (!size) return { error: "The picture's size could not be read. Save it again." };
    if (Math.max(size.width, size.height) > MAX_BANNER_PIXELS) {
      return { error: `A picture must be ${MAX_BANNER_PIXELS} pixels or smaller on each side.` };
    }
  }

  const logoId = newId();
  const logoKey = `platform/sponsors/${logoId}.${type.ext}`;
  try {
    await storage.putObject(logoKey, bytes, type.contentType);
  } catch (err) {
    logger.error({ err, logoKey }, "sponsor banner upload failed");
    return { error: "The banner could not be uploaded. Try again." };
  }
  return { logoId, logoKey };
}

/** A file left behind costs space and nothing else, so it never fails a request. */
async function discard(key: string): Promise<void> {
  try {
    await storage.deleteObject(key);
  } catch (err) {
    logger.error({ err, key }, "sponsor upload not deleted");
  }
}

/**
 * Adds a sponsor, or with an `id` field saves over one. Fields: `name`,
 * `uploadKey` (a banner put there after `startSponsorUpload`: needed when new,
 * the old one kept without it), `startsOn`, `endsOn`, `where` ("everywhere" or
 * "states") and any number of `states`. The upload is removed, whether the
 * sponsor is saved or refused.
 */
export async function saveSponsor(formData: FormData): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (!(formData instanceof FormData)) return { error: "Check the sponsor's details." };

  const uploadKey = formData.get("uploadKey") || null;
  if (uploadKey !== null && (typeof uploadKey !== "string" || !BANNER_UPLOAD_KEY.test(uploadKey))) {
    return { error: NOT_UPLOADED };
  }
  try {
    return await save(caller.id, formData, uploadKey);
  } finally {
    if (uploadKey !== null) await discard(uploadKey);
  }
}

async function save(
  actorId: string,
  formData: FormData,
  uploadKey: string | null,
): Promise<{ error?: string }> {
  const parsed = sponsorSchema.safeParse({
    name: formData.get("name"),
    startsOn: formData.get("startsOn"),
    endsOn: formData.get("endsOn"),
    where: formData.get("where"),
    states: formData.get("where") === "states" ? formData.getAll("states") : [],
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the sponsor's details." };
  }
  const { name, startsOn, endsOn } = parsed.data;
  const states = [...new Set(parsed.data.states)];

  const id = formData.get("id");
  if (id !== null) {
    const found =
      typeof id === "string" &&
      (await prisma.sponsor.findUnique({ where: { id }, select: { id: true } }));
    if (!found) return { error: NOT_FOUND };
  }

  let banner: { logoId: string; logoKey: string } | undefined;
  if (uploadKey !== null) {
    const taken = await takeBanner(uploadKey);
    if ("error" in taken) return taken;
    banner = taken;
  }

  const details = {
    name,
    startsOn: new Date(`${startsOn}T00:00:00Z`),
    endsOn: new Date(`${endsOn}T00:00:00Z`),
    states,
  };
  const metadata = { name, startsOn, endsOn, states, ...(banner && { logoId: banner.logoId }) };

  if (typeof id === "string") {
    await prisma.$transaction(async (tx) => {
      await tx.sponsor.update({ where: { id }, data: { ...details, ...banner } });
      await record(tx, actorId, "sponsor.update", "Sponsor", id, metadata);
    });
    return {};
  }

  if (!banner) return { error: "Choose a banner." };
  const added = { ...details, ...banner };
  await prisma.$transaction(async (tx) => {
    const created = await tx.sponsor.create({ data: added });
    await record(tx, actorId, "sponsor.create", "Sponsor", created.id, metadata);
  });
  return {};
}

export async function setSponsorEnabled(
  id: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  // Prisma drops an `undefined` filter, so an unchecked id could match anyone.
  if (typeof id !== "string") return { error: NOT_FOUND };
  if (typeof enabled !== "boolean") return { error: "Choose on or off." };

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.sponsor.updateMany({ where: { id }, data: { enabled } });
    if (count === 0) return { error: NOT_FOUND };
    await record(tx, caller.id, "sponsor.update", "Sponsor", id, { enabled });
    return {};
  });
}

export async function saveBreakSettings(
  everyMinutes: number,
  seconds: number,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  const parsed = breakSettingsSchema.safeParse({ everyMinutes, seconds });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const settings = parsed.data;

  await prisma.$transaction(async (tx) => {
    await tx.breakSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, ...settings },
      update: settings,
    });
    await record(tx, caller.id, "breaks.settings", "BreakSettings", SETTINGS_ID, settings);
  });
  return {};
}

/** Stops the weather forecast on every screen, or starts it again. */
export async function setWeatherBreaks(on: boolean): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (typeof on !== "boolean") return { error: "Choose on or off." };

  await prisma.$transaction(async (tx) => {
    await tx.breakSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, weather: on },
      update: { weather: on },
    });
    const action = on ? "breaks.weather.on" : "breaks.weather.off";
    await record(tx, caller.id, action, "BreakSettings", SETTINGS_ID, {});
  });
  return {};
}
