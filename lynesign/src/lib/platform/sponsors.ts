/**
 * The sponsors of the breaks and how often breaks happen, for the whole platform.
 * `breakSettings` and `activeSponsors` are read for a screen and check nothing.
 * Every other export calls `requirePlatform` before it touches the database.
 * Their arguments arrive through server actions, so none is trusted to have its
 * declared type. The breaks a sponsor was shown in are counted here and written
 * by the player events route.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { logger } from "@/lib/logging";
import { imageSize } from "@/lib/media/image-size";
import { storage } from "@/lib/storage";
import {
  breakSettingsSchema,
  LOGO_TOO_BIG,
  MAX_LOGO_BYTES,
  MAX_LOGO_PIXELS,
  sponsorSchema,
} from "@/lib/validation/breaks";

const DAY_MS = 24 * 60 * 60 * 1000;
const SETTINGS_ID = "platform";
const DEFAULT_SETTINGS = { everyMinutes: 3, seconds: 15 };

const NOT_FOUND = "That sponsor no longer exists.";

/** The kinds of logo taken, each known by the bytes it starts with. */
const LOGO_TYPES = [
  { contentType: "image/png", ext: "png", head: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { contentType: "image/jpeg", ext: "jpg", head: [0xff, 0xd8, 0xff] },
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

export async function breakSettings(): Promise<{ everyMinutes: number; seconds: number }> {
  const row = await prisma.breakSettings.findUnique({
    where: { id: SETTINGS_ID },
    select: { everyMinutes: true, seconds: true },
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
): Promise<{ id: string; name: string; logoId: string; logoKey: string }[]> {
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
    select: { id: true, name: true, logoId: true, logoKey: true },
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

/**
 * Stores an uploaded logo under an id of its own, or says why it is refused. The
 * type and size are read from the file's own bytes, whatever its name or
 * declared type.
 */
async function storeLogo(
  file: File,
): Promise<{ error: string } | { logoId: string; logoKey: string }> {
  // Checked before the file is read into memory.
  if (file.size > MAX_LOGO_BYTES) return { error: LOGO_TOO_BIG };
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = LOGO_TYPES.find(({ head }) => head.every((byte, i) => bytes[i] === byte));
  if (!type) return { error: "The logo must be a PNG or JPEG image." };
  const size = imageSize(bytes);
  if (!size) {
    return { error: "The logo's size could not be read. Save it again as a PNG or JPEG." };
  }
  if (Math.max(size.width, size.height) > MAX_LOGO_PIXELS) {
    return { error: `The logo must be ${MAX_LOGO_PIXELS} pixels or smaller on each side.` };
  }

  const logoId = randomUUID().replaceAll("-", "");
  const logoKey = `platform/sponsors/${logoId}.${type.ext}`;
  try {
    await storage.putObject(logoKey, bytes, type.contentType);
  } catch (err) {
    logger.error({ err, logoKey }, "sponsor logo upload failed");
    return { error: "The logo could not be uploaded. Try again." };
  }
  return { logoId, logoKey };
}

/**
 * Adds a sponsor, or with an `id` field saves over one. Fields: `name`, `logo`
 * (needed when new, kept when left empty), `startsOn`, `endsOn`, `where`
 * ("everywhere" or "states") and any number of `states`.
 */
export async function saveSponsor(formData: FormData): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (!(formData instanceof FormData)) return { error: "Check the sponsor's details." };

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

  const file = formData.get("logo");
  // A file field nothing was chosen for posts an empty file with no name.
  const chosen = typeof file !== "string" && file !== null && (file.size > 0 || file.name !== "");
  let logo: { logoId: string; logoKey: string } | undefined;
  if (chosen) {
    const stored = await storeLogo(file);
    if ("error" in stored) return stored;
    logo = stored;
  }

  const details = {
    name,
    startsOn: new Date(`${startsOn}T00:00:00Z`),
    endsOn: new Date(`${endsOn}T00:00:00Z`),
    states,
  };
  const metadata = { name, startsOn, endsOn, states, ...(logo && { logoId: logo.logoId }) };

  if (typeof id === "string") {
    await prisma.$transaction(async (tx) => {
      await tx.sponsor.update({ where: { id }, data: { ...details, ...logo } });
      await record(tx, caller.id, "sponsor.update", "Sponsor", id, metadata);
    });
    return {};
  }

  if (!logo) return { error: "Choose a logo." };
  const added = { ...details, ...logo };
  await prisma.$transaction(async (tx) => {
    const created = await tx.sponsor.create({ data: added });
    await record(tx, caller.id, "sponsor.create", "Sponsor", created.id, metadata);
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
