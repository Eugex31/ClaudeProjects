/**
 * The player releases LyneSign publishes and the Pis each is sent to. A release
 * file is uploaded straight to storage and accepted only when LyneSign signed
 * it. Every export calls `requirePlatform` before it touches the database. Their
 * arguments arrive through server actions, so none is trusted to have its
 * declared type.
 */

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { openRelease } from "@/lib/releases/format";
import { storage } from "@/lib/storage";

const MAX_RELEASE_BYTES = 20 * 1024 * 1024;
const CONTENT_TYPE = "application/octet-stream";
/** An upload is checked here, then copied to a key no upload URL can write to. */
const UPLOAD_KEY = /^platform\/release-uploads\/[0-9a-f]{32}$/;

const TOO_BIG = "A release file is 20 MB at most.";
const NOT_UPLOADED = "The upload is not there. Try again.";
const NO_RELEASE = "That release no longer exists.";

export type ReleaseRow = { id: string; version: string; sizeBytes: number; createdAt: Date };

const newId = () => randomUUID().replaceAll("-", "");

/** Where the server's copy of the public key is. The private half never comes here. */
async function publicKey(): Promise<string> {
  return (
    process.env.LYNESIGN_RELEASE_PUBLIC_KEY ||
    readFile(join(process.cwd(), "player", "release-key.pub"), "utf8")
  );
}

/** A URL the browser PUTs a release file of exactly `sizeBytes` to. */
export async function startReleaseUpload(
  sizeBytes: number,
): Promise<
  { key: string; upload: { url: string; headers: Record<string, string> } } | { error: string }
> {
  await requirePlatform("releases.publish");
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_RELEASE_BYTES) {
    return { error: TOO_BIG };
  }
  const key = `platform/release-uploads/${newId()}`;
  const { url, headers } = await storage.createUploadUrl(key, CONTENT_TYPE, sizeBytes);
  return { key, upload: { url, headers } };
}

/** The bytes of an upload, or null when another request has taken it away. */
async function read(key: string): Promise<Buffer | null> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of await storage.getObjectStream(key)) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  } catch (err) {
    if (await storage.headObject(key)) throw err;
    return null;
  }
}

/**
 * Publishes an upload as a release, if LyneSign signed it and its version is new.
 * The upload is removed, whether it is accepted or refused.
 */
export async function publishRelease(key: string): Promise<{ version: string } | { error: string }> {
  const caller = await requirePlatform("releases.publish");
  if (typeof key !== "string" || !UPLOAD_KEY.test(key)) return { error: NOT_UPLOADED };
  const trusted = await publicKey();

  const head = await storage.headObject(key);
  if (!head) return { error: NOT_UPLOADED };
  const tooBig = head.sizeBytes > MAX_RELEASE_BYTES;
  const bytes = tooBig ? null : await read(key);
  if (!bytes) {
    await storage.deleteObject(key);
    return { error: tooBig ? TOO_BIG : NOT_UPLOADED };
  }

  let version: string;
  try {
    ({ version } = openRelease(bytes, trusted));
  } catch (err) {
    await storage.deleteObject(key);
    return { error: (err as Error).message };
  }

  const storageKey = `platform/releases/${newId()}.lsrelease`;
  await storage.putObject(storageKey, bytes, CONTENT_TYPE);
  try {
    await prisma.$transaction(async (tx) => {
      const sizeBytes = bytes.length;
      const release = await tx.release.create({ data: { version, storageKey, sizeBytes } });
      await tx.auditLog.create({
        data: {
          organizationId: null,
          actorType: "USER",
          actorId: caller.id,
          action: "release.publish",
          targetType: "Release",
          targetId: release.id,
          metadata: { version, sizeBytes },
        },
      });
    });
  } catch (err) {
    await storage.deleteObject(storageKey);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      await storage.deleteObject(key);
      return { error: `Release ${version} is already published.` };
    }
    throw err;
  }
  await storage.deleteObject(key);
  return { version };
}

/** Every release, the last published first. */
export async function listReleases(): Promise<ReleaseRow[]> {
  await requirePlatform("devices.view");
  return prisma.release.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, version: true, sizeBytes: true, createdAt: true },
  });
}

/**
 * Sends a release to the chosen Pis, or to all, in place of any sent before.
 * Retired Pis are passed over. Each installs it between 2 and 4 in the morning,
 * or at once when it has no screen or `installNow` is set, which holds for 15
 * minutes (see `installsNow`). Answers how many.
 *
 * The order is for the version a Pi last reported, and ends when it reports
 * another: see `lib/devices/checkin.ts`.
 */
export async function offerRelease(
  releaseId: string,
  to: string[] | "all",
  installNow: boolean,
): Promise<{ count: number } | { error: string }> {
  const caller = await requirePlatform("releases.publish");
  // Prisma drops an `undefined` filter and takes an object as one.
  if (typeof releaseId !== "string") return { error: NO_RELEASE };
  const chosen =
    Array.isArray(to) && to.length > 0 && to.every((id) => typeof id === "string") ? to : null;
  if (to !== "all" && !chosen) return { error: "Choose a Pi." };
  const now = installNow === true;

  return prisma.$transaction(async (tx) => {
    const release = await tx.release.findUnique({
      where: { id: releaseId },
      select: { version: true },
    });
    if (!release) return { error: NO_RELEASE };

    const devices = await tx.device.updateManyAndReturn({
      where: { retiredAt: null, ...(chosen && { id: { in: chosen } }) },
      data: { releaseId, installNow: now, releaseOrderedAt: new Date() },
      select: { id: true, serial: true },
    });
    if (devices.length === 0) return { error: "No Pi in service was chosen." };
    // The rows are held by now, so no check-in can change a report in between.
    // A Pi that has made none is left null, and its first one says.
    await tx.$executeRaw`
      UPDATE "Device" SET "releaseFromVersion" = "report"->>'playerVersion'
      WHERE "id" IN (${Prisma.join(devices.map((device) => device.id))})
    `;
    await tx.auditLog.createMany({
      data: devices.map(({ id, serial }) => ({
        organizationId: null,
        actorType: "USER" as const,
        actorId: caller.id,
        action: "device.release",
        targetType: "Device",
        targetId: id,
        metadata: { serial, releaseId, version: release.version, installNow: now },
      })),
    });
    return { count: devices.length };
  });
}
