import { NextResponse, type NextRequest } from "next/server";

import { prisma } from "@/lib/db/root";
import { authenticateDevice } from "@/lib/player/device-auth";
import { toProblem } from "@/lib/errors";
import { withRequestId } from "@/lib/logging";
import { heartbeatSchema, type Heartbeat } from "@/lib/validation/heartbeat";

const MAX_BODY_BYTES = 4 * 1024; // a full report is a few hundred bytes

/**
 * The report a heartbeat may carry. The body is optional and liveness matters
 * more than it does, so one that is missing, oversized or malformed reads as
 * empty rather than failing the request.
 */
async function readReport(req: NextRequest): Promise<Heartbeat> {
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return {};
  const body: unknown = await req.json().catch(() => undefined);
  return heartbeatSchema.safeParse(body).data ?? {};
}

/**
 * `POST /api/player/heartbeat` -- a paired player reports it is alive. Bearer
 * device token in, `{ ok: true }` out; the screen's `lastSeenAt` is bumped and
 * its status held at `ONLINE`. A body may add `nowPlaying` and `lowSpace`; either
 * one left out keeps its stored value. `asleep` left out means awake, as a player
 * that cannot sleep never says so. Unknown or missing token is a 401 problem.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return withRequestId(async (log) => {
    try {
      const screen = await authenticateDevice(req);
      const { nowPlaying, lowSpace, asleep = false } = await readReport(req);
      const now = new Date();
      await prisma.screen.update({
        where: { id: screen.id },
        data: {
          lastSeenAt: now,
          status: "ONLINE",
          nowPlaying,
          nowPlayingAt: nowPlaying ? now : undefined,
          lowSpace,
          asleep,
        },
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      const problem = toProblem(err);
      if (problem.status >= 500) log.error({ err }, "heartbeat failed");
      return NextResponse.json(problem.body, { status: problem.status });
    }
  });
}
