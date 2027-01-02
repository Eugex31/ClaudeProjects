import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { readCapped } from "@/lib/devices/read-body";
import { NotFoundError, TooManyTriesError, ValidationError, toProblem } from "@/lib/errors";
import { withRequestId } from "@/lib/logging";
import { enrolDevice } from "@/lib/platform/devices";
import { addressOf, takeTry, tooManyTries } from "@/lib/rate-limit";

const MAX_BODY_BYTES = 8 * 1024; // a code, a serial number and a token are far less

const enrolSchema = z.object({
  code: z.string().trim().min(1).max(64),
  serial: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  screenToken: z.string().max(200).nullish(),
});

/** The body as JSON, or null when it is too large or not JSON. */
async function readJson(req: NextRequest): Promise<unknown> {
  const body = await readCapped(req, MAX_BODY_BYTES);
  if (body === null) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * `POST /api/player/enroll` -- a Pi exchanges a one-time license code for a key
 * of its own.
 *
 * There is no session: the code is what lets the Pi in. A Pi already paired with
 * a screen sends that screen's token too, and keeps playing it. A code that is
 * unknown, used or cancelled is a 404 problem, and an address that has sent too
 * many of those gets a 429.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return withRequestId(async (log) => {
    try {
      const parsed = enrolSchema.safeParse(await readJson(req));
      if (!parsed.success) {
        throw new ValidationError("A license code and the Pi's serial number are required.");
      }
      const { code, serial, screenToken } = parsed.data;

      const attempt = takeTry("enrol", addressOf(req.headers));
      if (!attempt) {
        throw new TooManyTriesError(tooManyTries("enrol"));
      }
      const reply = await enrolDevice({ code, serial, screenToken: screenToken ?? null });
      if (!reply) {
        throw new NotFoundError("That license code was not recognized.");
      }
      attempt.giveBack();

      log.info({ serial }, "device enrolled");
      return NextResponse.json(reply);
    } catch (err) {
      const problem = toProblem(err);
      if (problem.status >= 500) log.error({ err }, "enroll failed");
      return NextResponse.json(problem.body, { status: problem.status });
    }
  });
}
