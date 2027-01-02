import { NextResponse, type NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { newDeviceToken } from "@/lib/pairing";
import { holdScreen } from "@/lib/removal";
import { NotFoundError, TooManyTriesError, ValidationError, toProblem } from "@/lib/errors";
import { withRequestId } from "@/lib/logging";
import { addressOf, takeTry, tooManyTries } from "@/lib/rate-limit";

/**
 * `POST /api/player/pair` -- a player exchanges a one-time pairing code for a
 * long-lived device token.
 *
 * This route is device-authed, not session-authed: an unpaired screen has no
 * organization context, so it legitimately reads through the unscoped root
 * client with an explicit `where: { pairingCode }`. On success the pairing code
 * is consumed (set to null), `deviceTokenHash` is stored (never the raw token),
 * and the screen goes `ONLINE`. A LyneSign Pi that held the screen is left
 * without one. An unrecognized code is a 404 problem, and an address that has
 * sent too many of those gets a 429.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return withRequestId(async (log) => {
    try {
      const body: unknown = await req.json().catch(() => null);
      const pairingCode =
        body && typeof body === "object" && typeof (body as { pairingCode?: unknown }).pairingCode === "string"
          ? (body as { pairingCode: string }).pairingCode.trim()
          : "";
      if (!pairingCode) {
        throw new ValidationError("A pairing code is required.");
      }

      const attempt = takeTry("pair", addressOf(req.headers));
      if (!attempt) {
        throw new TooManyTriesError(tooManyTries("pair"));
      }

      const screen = await prisma.screen.findUnique({ where: { pairingCode } });
      if (!screen) {
        throw new NotFoundError("That pairing code was not recognized.");
      }

      const { raw, hash } = newDeviceToken();
      // The device before the screen: the lock order in `lib/devices/checkin.ts`.
      await prisma.$transaction(async (tx) => {
        // A Pi still assigned here would take the screen back at its next
        // check-in. One the team has just moved elsewhere no longer matches.
        const [held] = await tx.device.updateManyAndReturn({
          where: { screenId: screen.id },
          data: { screenId: null },
          select: { id: true },
        });
        if (held) {
          await tx.auditLog.create({
            data: {
              organizationId: null,
              actorType: "SYSTEM",
              actorId: held.id,
              action: "device.unassign",
              targetType: "Device",
              targetId: held.id,
              metadata: { screenId: screen.id },
            },
          });
        }
        // One removed just now has a code as good as unknown.
        if (!(await holdScreen(tx, screen.id))) {
          throw new NotFoundError("That pairing code was not recognized.");
        }
        await tx.screen.update({
          where: { id: screen.id },
          data: {
            deviceTokenHash: hash,
            pairingCode: null,
            status: "ONLINE",
            lastSeenAt: new Date(),
          },
        });
      });

      attempt.giveBack();
      log.info({ screenId: screen.id }, "screen paired");
      return NextResponse.json({
        deviceToken: raw,
        screenId: screen.id,
        pollIntervalSeconds: screen.pollIntervalSeconds,
      });
    } catch (err) {
      const problem = toProblem(err);
      if (problem.status >= 500) log.error({ err }, "pair failed");
      return NextResponse.json(problem.body, { status: problem.status });
    }
  });
}
