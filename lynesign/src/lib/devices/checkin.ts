/**
 * The check-in of an enrolled Pi: what it reports is kept, and the reply names
 * its screen, its location's time zone, any command waiting for it and any
 * release it is to install now. The caller is a Pi, so there is no session: the
 * route has already matched its key.
 *
 * A release sent to a Pi is a one-time order for the version it ran then. It is
 * over as soon as the Pi reports another, whether it installed the release or was
 * changed by hand, so that nothing is ever put back.
 *
 * LOCK ORDER: the `Device` row first, then the `Screen`. A check-in and a pairing
 * both follow it, and so must anything that assigns, unassigns or retires a Pi,
 * in one transaction. Holding the device row is what keeps its assignment still
 * while a token is written to the screen.
 *
 * `Device.screenTokenHash` records the token each Pi was last given, so that
 * ending a Pi's access ends that token and never another player's.
 */

import type { Device, Prisma } from "@prisma/client";

import { prisma } from "@/lib/db/root";
import { installsNow, realTimeZone } from "@/lib/devices/timing";
import type { CheckInReply, DeviceReport } from "@/lib/devices/types";
import { UnauthorizedError } from "@/lib/errors";
import { newDeviceToken } from "@/lib/pairing";
import { zonedNow } from "@/lib/player/schedule";
import { storage } from "@/lib/storage";

const COMMAND_LIFETIME_MS = 15 * 60_000;
/** A release is installed from 02:00 up to 04:00 where the screen is. */
const NIGHT_FROM_MINUTE = 2 * 60;
const NIGHT_UNTIL_MINUTE = 4 * 60;
const RELEASE_URL_TTL_SECONDS = 60 * 60;

/**
 * `device` is as it was when its key was matched, so only its id and key hash are
 * used. Everything else is read from the row once it is held, and a device since
 * retired or given another key is refused.
 */
export async function checkIn(
  device: Device,
  report: DeviceReport,
  now: Date,
): Promise<CheckInReply> {
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.device.updateManyAndReturn({
      where: { id: device.id, keyHash: device.keyHash, retiredAt: null },
      data: { lastSeenAt: now, report },
    });
    if (!row) throw new UnauthorizedError("That device key was not recognized.");
    const order = await settleOrder(tx, row, report.playerVersion);
    // The first word from a Pi that was down ends its outage, worker or none.
    if (row.screenId) {
      await tx.deviceOutage.updateMany({
        where: { deviceId: row.id, screenId: row.screenId, endedAt: null, startedAt: { lt: now } },
        data: { endedAt: now },
      });
    }

    const screen = row.screenId
      ? await tx.screen.findUnique({
          where: { id: row.screenId, archivedAt: null },
          select: {
            id: true,
            deviceTokenHash: true,
            pollIntervalSeconds: true,
            location: { select: { timeZone: true } },
          },
        })
      : null;
    const timeZone = realTimeZone(screen?.location.timeZone);
    // A Pi with no screen has nobody to interrupt.
    const due = !screen || installsNow(order, now) || isNight(timeZone, now);

    return {
      ok: true,
      screen: screen ? await screenReply(tx, row, screen, report.screenId) : { kind: "none" },
      timeZone,
      command: await collectCommand(tx, row, now),
      release: due ? await releaseReply(tx, order, report) : null,
    };
  });
}

/**
 * Ends the Pi's release order once it reports a version other than the one the
 * order was for, or notes that version for a Pi that had reported none when it
 * was sent. Answers the row as it now is.
 */
async function settleOrder(
  tx: Prisma.TransactionClient,
  row: Device,
  playerVersion: string,
): Promise<Device> {
  if (!row.releaseId || row.releaseFromVersion === playerVersion) return row;
  const data =
    row.releaseFromVersion === null
      ? { releaseFromVersion: playerVersion }
      : { releaseId: null, releaseFromVersion: null, releaseOrderedAt: null, installNow: false };
  return tx.device.update({ where: { id: row.id }, data });
}

/** Never without a time zone, so that a Pi waits to be told to install. */
function isNight(timeZone: string | null, now: Date): boolean {
  if (!timeZone) return false;
  const { minute } = zonedNow(now, timeZone);
  return minute >= NIGHT_FROM_MINUTE && minute < NIGHT_UNTIL_MINUTE;
}

/** The release sent to this Pi, unless it runs it already or has rolled it back. */
async function releaseReply(
  tx: Prisma.TransactionClient,
  { releaseId }: Device,
  { playerVersion, failedVersion }: DeviceReport,
): Promise<CheckInReply["release"]> {
  if (!releaseId) return null;
  const release = await tx.release.findUnique({ where: { id: releaseId } });
  if (!release || release.version === playerVersion || release.version === failedVersion) {
    return null;
  }
  const url = await storage.createDownloadUrl(release.storageKey, RELEASE_URL_TTL_SECONDS);
  return { id: release.id, version: release.version, url };
}

/**
 * A Pi keeps its token only if it says it plays this screen and the screen's
 * token is still the one it was given. Otherwise it is sent a new one, which
 * ends the one before. So a reply lost on the way is made good by the next
 * check-in.
 */
async function screenReply(
  tx: Prisma.TransactionClient,
  { id, screenTokenHash }: Device,
  screen: { id: string; deviceTokenHash: string | null; pollIntervalSeconds: number },
  playing: string | null,
): Promise<CheckInReply["screen"]> {
  const holds = screenTokenHash !== null && screen.deviceTokenHash === screenTokenHash;
  if (playing === screen.id && holds) return { kind: "keep" };
  const { raw, hash } = newDeviceToken();
  await tx.screen.update({ where: { id: screen.id }, data: { deviceTokenHash: hash } });
  await tx.device.update({ where: { id }, data: { screenTokenHash: hash } });
  return {
    kind: "use",
    screenId: screen.id,
    deviceToken: raw,
    pollIntervalSeconds: screen.pollIntervalSeconds,
  };
}

/**
 * The waiting command, handed out once, or nothing when it has waited too long.
 * The caller holds the device row, so no other check-in can be given it too.
 */
async function collectCommand(
  tx: Prisma.TransactionClient,
  { id, command, commandAt }: Device,
  now: Date,
): Promise<CheckInReply["command"]> {
  if (!command) return null;
  await tx.device.update({ where: { id }, data: { command: null, commandAt: null } });
  const fresh = commandAt && now.getTime() - commandAt.getTime() < COMMAND_LIFETIME_MS;
  if (!fresh) return null;
  return command === "restart-player" || command === "reboot" ? command : null;
}
