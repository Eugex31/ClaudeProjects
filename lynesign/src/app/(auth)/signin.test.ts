import { describe, it, expect, vi } from "vitest";
import { prisma } from "@/lib/db/root";
import { sendMail } from "@/lib/email";
import { hashPassword } from "@/lib/auth/password";

/** Where the requests of a test come from. Unset, as on this computer. */
const from = vi.hoisted(() => ({ address: "" }));
const requestHeaders = async () => new Headers(from.address ? { "x-forwarded-for": from.address } : {});
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: vi.fn(), get: vi.fn(), delete: vi.fn() }),
  headers: requestHeaders,
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendMail: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("REDIRECT");
  }),
}));

describe("signInWithPassword", () => {
  it("accepts a correct password", async () => {
    const email = `si-${Date.now()}@x.com`;
    await prisma.user.create({
      data: { email, hashedPassword: await hashPassword("correcthorsebattery") },
    });
    const { signInWithPassword } = await import("@/app/(auth)/actions");
    const fd = new FormData();
    fd.set("email", email);
    fd.set("password", "correcthorsebattery");
    await expect(signInWithPassword(fd)).rejects.toThrow("REDIRECT");
  });

  it("rejects a wrong password with a generic message", async () => {
    const email = `si2-${Date.now()}@x.com`;
    await prisma.user.create({
      data: { email, hashedPassword: await hashPassword("correcthorsebattery") },
    });
    const { signInWithPassword } = await import("@/app/(auth)/actions");
    const fd = new FormData();
    fd.set("email", email);
    fd.set("password", "nope");
    expect((await signInWithPassword(fd)).error).toMatch(/not correct/);
  });

  it("rejects an unknown email with the same generic message", async () => {
    const { signInWithPassword } = await import("@/app/(auth)/actions");
    const fd = new FormData();
    fd.set("email", `ghost-${Date.now()}@x.com`);
    fd.set("password", "whatever12345");
    expect((await signInWithPassword(fd)).error).toMatch(/not correct/);
  });
});

describe("attempt limits", () => {
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [name, value] of Object.entries(fields)) fd.set(name, value);
    return fd;
  };

  async function member(prefix: string) {
    const email = `${prefix}-${Date.now()}@x.com`;
    await prisma.user.create({
      data: { email, hashedPassword: await hashPassword("correcthorsebattery") },
    });
    return email;
  }

  it("refuses an address after ten wrong passwords, even with the right one", async () => {
    const email = await member("lim");
    const { signInWithPassword } = await import("@/app/(auth)/actions");
    from.address = "203.0.113.10";
    for (let i = 0; i < 10; i += 1) {
      expect((await signInWithPassword(form({ email, password: "nope" }))).error).toMatch(
        /not correct/,
      );
    }

    const right = form({ email, password: "correcthorsebattery" });
    expect((await signInWithPassword(right)).error).toMatch(/Too many tries/);

    from.address = "203.0.113.11";
    await expect(signInWithPassword(right)).rejects.toThrow("REDIRECT");
  });

  it("does not count a sign in that worked", async () => {
    const email = await member("lim-ok");
    const { signInWithPassword } = await import("@/app/(auth)/actions");
    from.address = "203.0.113.12";
    for (let i = 0; i < 12; i += 1) {
      await expect(
        signInWithPassword(form({ email, password: "correcthorsebattery" })),
      ).rejects.toThrow("REDIRECT");
    }
  });

  it("sends an address five reset links an hour at most", async () => {
    const email = await member("lim-reset");
    const { requestPasswordReset } = await import("@/app/(auth)/actions");
    from.address = "203.0.113.13";
    for (let i = 0; i < 5; i += 1) {
      expect(await requestPasswordReset(form({ email }))).toEqual({ ok: true });
    }

    expect(await requestPasswordReset(form({ email }))).toEqual({
      error: "Too many tries. Wait 60 minutes and try again.",
    });
    expect(
      await prisma.verificationToken.count({ where: { identifier: `pwreset:${email}` } }),
    ).toBe(5);
    expect(sendMail).toHaveBeenCalledTimes(5);
  });
});
