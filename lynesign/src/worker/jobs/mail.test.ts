import { beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { resetDb } from "@/test/helpers/db";
import { sendInvitationEmails } from "@/worker/jobs/sendInvitationEmails";

const send = vi.fn();
vi.mock("@/lib/email", () => ({ sendMail: (msg: unknown) => send(msg) }));

const QUEUED = new Date("2026-12-31T18:00:00.000Z");
const after = (minutes: number) => new Date(QUEUED.getTime() + minutes * 60_000);

const queue = () =>
  prisma.outboundEmail.create({
    data: { to: "a@b.test", subject: "Pi down", html: "<p></p>", createdAt: QUEUED },
  });
const row = () => prisma.outboundEmail.findFirstOrThrow();

beforeEach(async () => {
  await resetDb();
  send.mockReset();
});

describe("sendInvitationEmails", () => {
  it("retries further and further apart, for six hours", async () => {
    await queue();
    send.mockRejectedValue(new Error("no mail server"));

    for (const minutes of [0, 1, 10, 60, 360]) {
      expect((await sendInvitationEmails(after(minutes - 0.5))).failed).toBe(minutes === 0 ? 1 : 0);
      if (minutes > 0) expect((await sendInvitationEmails(after(minutes))).failed).toBe(1);
    }

    expect((await row()).attempts).toBe(5);
    expect((await sendInvitationEmails(after(10_000))).failed).toBe(0);
  });

  it("sends once the mail server is back", async () => {
    await queue();
    send.mockRejectedValueOnce(new Error("no mail server")).mockResolvedValue(undefined);
    await sendInvitationEmails(after(0));

    expect(await sendInvitationEmails(after(30))).toEqual({ sent: 1, failed: 0 });
    expect((await row()).status).toBe("SENT");
  });

  // Messages waiting out their delay must not take the places of new ones.
  it("is not held up by messages that are waiting to be retried", async () => {
    for (let i = 0; i < 25; i += 1) await queue();
    send.mockRejectedValue(new Error("no mail server"));
    await sendInvitationEmails(after(0));
    await sendInvitationEmails(after(0));
    send.mockReset();
    await queue();

    expect(await sendInvitationEmails(after(0))).toEqual({ sent: 1, failed: 0 });
  });
});
