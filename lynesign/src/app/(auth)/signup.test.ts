import { describe, it, expect, vi } from "vitest";
import { prisma } from "@/lib/db/root";

/** Where the requests of a test come from. Unset, as on this computer. */
const from = vi.hoisted(() => ({ address: "" }));
const requestHeaders = async () => new Headers(from.address ? { "x-forwarded-for": from.address } : {});
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: vi.fn(), get: vi.fn() }),
  headers: requestHeaders,
}));
const redirectMock = vi.fn(() => {
  throw new Error("REDIRECT");
});
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

describe("signUp", () => {
  it("creates user, org, owner membership, and a trial subscription", async () => {
    const { signUp } = await import("@/app/(auth)/actions");
    // Filter by the unique email, not the name: another test file deletes all
    // organizations (cascading memberships), which would leave a stale
    // name-matched user with no membership on repeat runs.
    const email = `dana-${Date.now()}@x.com`;
    const fd = new FormData();
    fd.set("name", "Dana");
    fd.set("email", email);
    fd.set("password", "correcthorsebattery");
    fd.set("organizationName", "Dana Signs");
    await expect(signUp(fd)).rejects.toThrow("REDIRECT");

    const user = await prisma.user.findFirst({
      where: { email },
      include: {
        memberships: { include: { organization: { include: { subscription: true } } } },
      },
    });
    expect(user?.memberships[0].role).toBe("OWNER");
    expect(user?.memberships[0].organization.subscription?.planKey).toBe("TRIAL");
  });

  it("rejects a duplicate email without throwing", async () => {
    const { signUp } = await import("@/app/(auth)/actions");
    const email = `dup-${Date.now()}@x.com`;
    const a = new FormData();
    a.set("name", "A");
    a.set("email", email);
    a.set("password", "correcthorsebattery");
    a.set("organizationName", "A");
    await expect(signUp(a)).rejects.toThrow("REDIRECT");
    const b = new FormData();
    b.set("name", "B");
    b.set("email", email);
    b.set("password", "correcthorsebattery");
    b.set("organizationName", "B");
    const res = await signUp(b);
    expect(res.error).toMatch(/already exists/);
  });
});

describe("signUp attempt limit", () => {
  it("creates nothing after ten accounts from one address in an hour", async () => {
    const { signUp } = await import("@/app/(auth)/actions");
    const stamp = Date.now();
    const form = (n: number) => {
      const fd = new FormData();
      fd.set("name", "Dana");
      fd.set("email", `many-${stamp}-${n}@x.com`);
      fd.set("password", "correcthorsebattery");
      fd.set("organizationName", `Many ${n}`);
      return fd;
    };
    from.address = "203.0.113.20";
    for (let n = 0; n < 10; n += 1) await expect(signUp(form(n))).rejects.toThrow("REDIRECT");

    expect(await signUp(form(10))).toEqual({
      error: "Too many tries. Wait 60 minutes and try again.",
    });
    expect(await prisma.user.count({ where: { email: `many-${stamp}-10@x.com` } })).toBe(0);
  });
});
