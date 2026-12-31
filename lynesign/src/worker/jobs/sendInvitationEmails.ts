import { prisma } from "@/lib/db/root";
import { sendMail } from "@/lib/email";
import { logger } from "@/lib/logging";

const BATCH_SIZE = 20;
/**
 * How long after it was queued each attempt may be made, so that a mail server
 * that is down for some hours loses nothing.
 */
const WAITS_MS = [0, 1, 10, 60, 360].map((minutes) => minutes * 60_000);

/**
 * Drains the `OutboundEmail` queue: sends every PENDING row and retries any
 * FAILED row that still has attempts left and has waited long enough. After five
 * attempts a row stays FAILED and is skipped. Runs unscoped; the queue is a
 * global table with no tenant.
 */
export async function sendInvitationEmails(
  now: Date = new Date(),
): Promise<{ sent: number; failed: number }> {
  const pending = await prisma.outboundEmail.findMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      // The first attempt is not timed: the row's time is the database's clock.
      OR: WAITS_MS.map((wait, attempts) => ({
        attempts,
        ...(wait > 0 && { createdAt: { lte: new Date(now.getTime() - wait) } }),
      })),
    },
    orderBy: { createdAt: "asc" },
    take: BATCH_SIZE,
  });

  let sent = 0;
  let failed = 0;

  for (const mail of pending) {
    try {
      await sendMail({ to: mail.to, subject: mail.subject, html: mail.html });
      await prisma.outboundEmail.update({
        where: { id: mail.id },
        data: { status: "SENT", sentAt: new Date(), lastError: null },
      });
      sent += 1;
    } catch (e) {
      await prisma.outboundEmail.update({
        where: { id: mail.id },
        data: { status: "FAILED", attempts: { increment: 1 }, lastError: String(e) },
      });
      failed += 1;
    }
  }

  if (sent > 0 || failed > 0) {
    logger.info({ sent, failed }, "processed outbound email queue");
  }
  return { sent, failed };
}
