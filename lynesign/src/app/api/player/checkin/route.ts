import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { checkIn } from "@/lib/devices/checkin";
import { readCapped } from "@/lib/devices/read-body";
import type { DeviceReport } from "@/lib/devices/types";
import { UnauthorizedError, ValidationError, toProblem } from "@/lib/errors";
import { withRequestId } from "@/lib/logging";
import { deviceFromKey } from "@/lib/platform/devices";

const MAX_BODY_BYTES = 8 * 1024; // a full report is under 1 KB

/**
 * A string the database can hold: PostgreSQL refuses a NUL, which TVs can send,
 * and half of a surrogate pair.
 */
const text = (max: number) =>
  z
    .string()
    .max(max)
    .transform((value) => value.replaceAll("\u0000", "").toWellFormed());
const count = z.number().int().nonnegative();

/** Keys not named here are dropped, so nothing else a Pi sends is stored. */
const reportSchema: z.ZodType<DeviceReport> = z.object({
  serial: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  model: text(200),
  osVersion: text(200),
  playerVersion: text(64),
  uptimeSeconds: z.number().nonnegative(),
  temperatureC: z.number().nullable(),
  throttled: count.nullable(),
  freeBytes: count.nullable(),
  memoryBytes: count.nullable().optional(),
  network: z.object({ type: z.enum(["ethernet", "wifi", "none"]), ip: text(64).nullable() }),
  tv: z.object({ make: text(64), model: text(64), width: count, height: count }).nullable(),
  screenId: text(64).nullable(),
  failedVersion: text(64).nullable(),
});

/** The report in the body, or null when it is too large or not one. */
async function readReport(req: NextRequest): Promise<DeviceReport | null> {
  const body = await readCapped(req, MAX_BODY_BYTES);
  if (body === null) return null;
  try {
    return reportSchema.safeParse(JSON.parse(body)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * `POST /api/player/checkin` -- an enrolled Pi reports, once a minute, and is
 * told which screen to play and what to do.
 *
 * Authorized by the Pi's own key as a bearer token. A key that is unknown or
 * retired is a 401 problem, and a report that is malformed or over 8 KB a 400.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return withRequestId(async (log) => {
    try {
      const key = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")?.trim() ?? "")?.[1];
      // The key first, so that nothing is read for a stranger. The body arrives as
      // slowly as the Pi's network, so `checkIn` looks at the device again.
      const device = key ? await deviceFromKey(key) : null;
      if (!device) {
        throw new UnauthorizedError("That device key was not recognized.");
      }
      const report = await readReport(req);
      if (!report) {
        const { body } = toProblem(new ValidationError("That report is not valid."));
        return NextResponse.json(body, { status: 400 });
      }

      return NextResponse.json(await checkIn(device, report, new Date()));
    } catch (err) {
      const problem = toProblem(err);
      if (problem.status >= 500) log.error({ err }, "checkin failed");
      return NextResponse.json(problem.body, { status: problem.status });
    }
  });
}
