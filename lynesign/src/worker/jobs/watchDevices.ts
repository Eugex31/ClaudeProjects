import { formatDistance } from "date-fns";

import { isDown, SILENT_MS, TOGETHER_MS, type Watched } from "@/lib/alerts/down";
import { prisma } from "@/lib/db/root";
import { realTimeZone } from "@/lib/devices/timing";
import { pisBackEmail, pisDownEmail, type PiNotice } from "@/lib/email/templates";
import { hoursOfScreen } from "@/lib/hours/of-screen";
import { logger } from "@/lib/logging";

/** A time by the clock of the Pi's place, which the reader may not share. */
const clock = (at: Date, timeZone: string | null) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? "UTC",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(at);

const subject = (pis: PiNotice[], state: "down" | "back") =>
  pis.length === 1
    ? `LyneSign: Pi ${state} at ${pis[0].location}`
    : `LyneSign: ${pis.length} Pis ${state}`;

/**
 * Opens an outage for each Pi that has gone down and closes it for each that is
 * back, telling the team's Owners and Managers. The record and its emails are
 * written together, so neither is lost or sent twice.
 */
export async function watchDevices(
  now: Date = new Date(),
  since?: Date,
): Promise<{ down: number; back: number }> {
  const counts = await prisma.$transaction(async (tx) => {
    // One look at a time, however many workers run.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lynesign:watch-devices'))`;

    const devices = await tx.device.findMany({
      where: {
        OR: [
          { retiredAt: null, screenId: { not: null } },
          { outages: { some: { backSentAt: null } } },
        ],
      },
      orderBy: { serial: "asc" },
      include: {
        outages: { where: { backSentAt: null }, orderBy: { startedAt: "asc" } },
        screen: {
          select: {
            name: true,
            hours: true,
            location: { select: { name: true, hours: true, timeZone: true } },
            organization: { select: { name: true } },
          },
        },
      },
    });

    const notice = (
      device: (typeof devices)[number],
      place: { customer: string; location: string; screen: string },
      when: string,
    ): PiNotice => ({
      name: device.tag || device.serial,
      ...place,
      when,
      url: `${process.env.AUTH_URL}/admin/devices/${device.id}`,
    });

    const back: PiNotice[] = [];
    // Outages still open that this look ends, and those a check-in had ended.
    const ending: string[] = [];
    const ended: string[] = [];
    const candidates: {
      device: (typeof devices)[number];
      screen: NonNullable<(typeof devices)[number]["screen"]>;
      watched: Watched;
    }[] = [];
    for (const device of devices) {
      const screen = device.retiredAt ? null : device.screen;
      let stillOut = false;
      for (const outage of device.outages) {
        if (!outage.endedAt) {
          // Off its screen: nothing came back, so there is nothing to tell.
          if (!screen || device.screenId !== outage.screenId) {
            ending.push(outage.id);
            continue;
          }
          if (!device.lastSeenAt || device.lastSeenAt <= outage.startedAt) {
            stillOut = true;
            continue;
          }
          ending.push(outage.id);
        } else {
          ended.push(outage.id);
        }
        const lasted = formatDistance(outage.startedAt, outage.endedAt ?? now);
        back.push(notice(device, outage, `Down for ${lasted}`));
      }
      if (!stillOut && screen) {
        const hours = hoursOfScreen(screen.hours, screen.location);
        candidates.push({ device, screen, watched: { lastSeenAt: device.lastSeenAt, hours } });
      }
    }

    const silentFor = (ms: number) =>
      candidates.filter(({ watched }) => isDown(watched, now, ms, since));
    const overdue = silentFor(SILENT_MS);
    const failed = silentFor(SILENT_MS - TOGETHER_MS).filter(({ watched }) =>
      overdue.some(
        (other) =>
          Math.abs(watched.lastSeenAt!.getTime() - other.watched.lastSeenAt!.getTime()) <=
          TOGETHER_MS,
      ),
    );
    const down = failed.map(({ device, screen }) => {
      const place = {
        customer: screen.organization.name,
        location: screen.location.name,
        screen: screen.name,
      };
      const lastSeenAt = device.lastSeenAt!;
      const heard = clock(lastSeenAt, realTimeZone(screen.location.timeZone));
      return {
        record: { deviceId: device.id, screenId: device.screenId!, ...place, startedAt: lastSeenAt },
        notice: notice(device, place, `Last heard from ${heard}`),
      };
    });

    if (ending.length > 0) {
      await tx.deviceOutage.updateMany({
        where: { id: { in: ending } },
        data: { endedAt: now, backSentAt: now },
      });
    }
    if (ended.length > 0) {
      await tx.deviceOutage.updateMany({ where: { id: { in: ended } }, data: { backSentAt: now } });
    }
    if (down.length > 0) {
      await tx.deviceOutage.createMany({ data: down.map((d) => d.record) });
    }

    const emails: { subject: string; html: string }[] = [];
    if (down.length > 0) {
      const pis = down.map((d) => d.notice);
      emails.push({ subject: subject(pis, "down"), html: pisDownEmail(pis) });
    }
    if (back.length > 0) {
      emails.push({ subject: subject(back, "back"), html: pisBackEmail(back) });
    }
    if (emails.length > 0) {
      const team = await tx.user.findMany({
        where: { platformRole: { in: ["OWNER", "MANAGER"] }, platformRemovedAt: null },
        select: { email: true },
      });
      await tx.outboundEmail.createMany({
        data: team.flatMap(({ email }) =>
          emails.map((mail) => ({ to: email, status: "PENDING" as const, ...mail })),
        ),
      });
    }

    return { down: down.length, back: back.length };
    // A power cut can silence thousands at once.
  }, { timeout: 30_000 });

  if (counts.down > 0 || counts.back > 0) logger.info(counts, "Pis went down or came back");
  return counts;
}

/** A Pi can only report while the app answers, so silence means nothing when it does not. */
export async function appAnswers(): Promise<boolean> {
  const url = `${process.env.AUTH_URL}/api/health`;
  try {
    const reply = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (reply.ok) return true;
  } catch {
    // Refused, unreachable or too slow: the same to a Pi.
  }
  logger.warn({ url }, "the app does not answer, not watching the Pis");
  return false;
}

/** A longer pause than this between two looks means nobody was watching. */
const GAP_MS = 3 * 60_000;

/**
 * Looks at the Pis, counting silence only from when the watching began. A worker
 * that was off, a machine that slept, or an app that was down starts the count
 * again, and so does not report the whole fleet down.
 */
export function createWatch(
  healthy = appAnswers,
  look: (now: Date, since: Date) => Promise<unknown> = watchDevices,
) {
  let since: Date | null = null;
  let last: Date | null = null;
  return async (now: Date = new Date()) => {
    if (!(await healthy())) return;
    if (!since || !last || now.getTime() - last.getTime() > GAP_MS) since = now;
    await look(now, since);
    // Only a look that worked counts as watching.
    last = now;
  };
}
