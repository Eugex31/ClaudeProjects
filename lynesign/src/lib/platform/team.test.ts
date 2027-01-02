/**
 * LyneSign's own team: only an Owner changes who is on it, a removed person keeps
 * no way in, the platform always has an Owner, and every input is hostile.
 */

import { randomUUID } from "node:crypto";
import type { PlatformRole, User } from "@prisma/client";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import {
  acceptInvite,
  acceptTeamInvite,
  requestPasswordReset,
  resetPassword,
  signInWithPassword,
} from "@/app/(auth)/actions";
import { inviteMember } from "@/app/(app)/users/actions";
import { supportActorIds } from "@/lib/audit";
import { requireUser, SUPPORT_ORG_COOKIE } from "@/lib/auth/context";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createCredentialsSession, getServerAuth, SESSION_COOKIE } from "@/lib/auth/session";
import { prisma } from "@/lib/db/root";
import {
  cancelInvitation,
  changeTeamRole,
  inviteTeamMember,
  listInvitedCustomers,
  listTeam,
  removeTeamMember,
} from "@/lib/platform/team";
import { serverAuth } from "@/test/helpers/auth";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

/** The browser's cookies. */
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));

/** Who the next calls are made by, whatever the cookies say. For two browsers at once. */
const callers: { id: string; email: string; platformRole: PlatformRole }[] = [];
/** `auth()` reads the session from the database on every call, through the real callback. */
vi.mock("next-auth", () => ({
  default: () => ({
    auth: async () => {
      const forced = callers.shift();
      if (forced) return { user: forced };
      const sessionToken = jar.get(SESSION_COOKIE);
      return sessionToken ? serverAuth(sessionToken) : null;
    },
  }),
}));

/** Runs while an action is between working on a password and writing anything. */
const meanwhile: { verify?: () => Promise<void>; hash?: () => Promise<void> } = {};
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/password")>();
  return {
    hashPassword: async (password: string) => {
      const hash = await real.hashPassword(password);
      await meanwhile.hash?.();
      return hash;
    },
    verifyPassword: async (password: string, hash: string) => {
      const matches = await real.verifyPassword(password, hash);
      await meanwhile.verify?.();
      return matches;
    },
  };
});

const sendMail = vi.fn();
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendMail: (...args: unknown[]) => sendMail(...args),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const INVALID = "That invitation is invalid or has expired.";
const LAST_OWNER = "The platform needs at least one Owner.";
const NOT_ON_TEAM = "That person is not on the team.";
const PASSWORD = "correct-horse-battery";

const address = (label = "team") => `${label}-${randomUUID()}@example.test`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const acceptForm = (name = "New Person", password = PASSWORD) => form({ name, password });

async function person(platformRole: PlatformRole | null, data: Partial<User> = {}) {
  return prisma.user.create({ data: { email: address(), platformRole, ...data } });
}

/** Gives this browser a session of its own for `user`, and nothing else. */
async function signIn(user: { id: string }) {
  jar.clear();
  jar.set(SESSION_COOKIE, await createCredentialsSession(user.id));
}

async function signInAs(platformRole: PlatformRole) {
  const user = await person(platformRole);
  await signIn(user);
  return user;
}

/** Invites `email` as whoever is signed in, and answers the stored invitation. */
async function invite(email: string, role: PlatformRole = "SUPPORT") {
  expect(await inviteTeamMember(email, role)).toEqual({});
  return prisma.platformInvitation.findFirstOrThrow({ where: { email, acceptedAt: null } });
}

/** Accepts in a browser with no session, and leaves it signed in as the new person. */
async function accept(token: string, data = acceptForm()) {
  jar.clear();
  await expect(acceptTeamInvite(token, data)).rejects.toThrow("REDIRECT:/admin");
}

const userByEmail = (email: string) => prisma.user.findUniqueOrThrow({ where: { email } });

/** The platform entries a person made: those attached to no organization. */
const entries = async (actorId: string) =>
  prisma.auditLog.findMany({
    where: { actorId, organizationId: null, action: { startsWith: "team." } },
    orderBy: { createdAt: "asc" },
  });

beforeAll(seedPlans);
beforeEach(async () => {
  jar.clear();
  callers.length = 0;
  meanwhile.verify = undefined;
  meanwhile.hash = undefined;
  sendMail.mockClear();
  // The Owner rules count every Owner there is, so each test starts with none.
  await prisma.user.updateMany({
    where: { platformRole: "OWNER", platformRemovedAt: null },
    data: { platformRemovedAt: new Date() },
  });
});

describe("who reaches the team", () => {
  it("only an owner reaches any team function", async () => {
    await signInAs("OWNER");
    const pending = await invite(address());
    const target = await person("SUPPORT");
    const email = address();
    const calls: [string, () => Promise<unknown>][] = [
      ["listTeam", () => listTeam()],
      ["inviteTeamMember", () => inviteTeamMember(email, "OWNER")],
      ["cancelInvitation", () => cancelInvitation(pending.id)],
      ["changeTeamRole", () => changeTeamRole(target.id, "OWNER")],
      ["removeTeamMember", () => removeTeamMember(target.id)],
      ["listInvitedCustomers", () => listInvitedCustomers(target.id)],
    ];
    async function expectAllRefused(reason: string) {
      for (const [name, call] of calls) await expect(call(), name).rejects.toThrow(reason);
    }

    for (const role of ["MANAGER", "SUPPORT", null] as const) {
      await signIn(await person(role));
      await expectAllRefused("NOT_FOUND");
    }
    await signIn(await person("OWNER", { platformRemovedAt: new Date() }));
    await expectAllRefused("REDIRECT:/login");
    jar.clear();
    await expectAllRefused("REDIRECT:/login");

    expect(await prisma.platformInvitation.count({ where: { email } })).toBe(0);
    expect(await prisma.platformInvitation.count({ where: { id: pending.id } })).toBe(1);
    await expect(userByEmail(target.email)).resolves.toMatchObject({
      platformRole: "SUPPORT",
      platformRemovedAt: null,
    });
  });

  it("lists the team and the open invitations, without removed people", async () => {
    const owner = await signInAs("OWNER");
    const manager = await person("MANAGER", { name: "Mo" });
    const removed = await person("SUPPORT", { platformRemovedAt: new Date() });
    const open = await invite(address(), "MANAGER");
    const accepted = await invite(address());
    await accept(accepted.token);
    await signIn(owner);

    const { members, invitations } = await listTeam();

    expect(members.find((m) => m.userId === manager.id)).toEqual({
      userId: manager.id,
      name: "Mo",
      email: manager.email,
      role: "MANAGER",
      joinedAt: manager.createdAt,
    });
    expect(members.map((m) => m.userId)).toContain(owner.id);
    expect(members.map((m) => m.userId)).not.toContain(removed.id);
    expect(invitations.find((i) => i.id === open.id)).toEqual({
      id: open.id,
      email: open.email,
      role: "MANAGER",
      url: `${process.env.AUTH_URL}/team-invite/${open.token}`,
      expired: false,
    });
    expect(invitations.map((i) => i.id)).not.toContain(accepted.id);
  });
});

describe("inviting", () => {
  it("invite stores the email trimmed and lowercased, and queues the link", async () => {
    const owner = await signInAs("OWNER");
    const email = address();

    expect(await inviteTeamMember(`  ${email.toUpperCase()} `, "MANAGER")).toEqual({});

    const stored = await prisma.platformInvitation.findFirstOrThrow({ where: { email } });
    expect(stored).toMatchObject({ role: "MANAGER", invitedByUserId: owner.id, acceptedAt: null });
    const lifetime = stored.expiresAt.getTime() - Date.now();
    expect(lifetime / (24 * 60 * 60 * 1000)).toBeCloseTo(7, 1);
    const [mail, ...more] = await prisma.outboundEmail.findMany({ where: { to: email } });
    expect(more).toEqual([]);
    expect(mail.status).toBe("PENDING");
    expect(mail.html).toContain(`${process.env.AUTH_URL}/team-invite/${stored.token}`);
    expect(mail.html).toContain("Manager");
    // Not an account until it is accepted.
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it("refuses hostile input, and writes nothing", async () => {
    const owner = await signInAs("OWNER");
    const email = address();
    const pending = await invite(address());
    const target = await person("SUPPORT");
    const hostile = <T>(value: unknown) => value as T;

    for (const bad of [undefined, null, 7, { contains: "@" }, [email], "not an address"]) {
      expect(await inviteTeamMember(hostile(bad), "SUPPORT")).toEqual({
        error: "Enter a valid email address.",
      });
    }
    for (const bad of [undefined, null, "ADMIN", "owner", ["OWNER"], { set: "OWNER" }]) {
      expect(await inviteTeamMember(email, hostile(bad))).toEqual({
        error: "Choose a role from the list.",
      });
      expect(await changeTeamRole(target.id, hostile(bad))).toEqual({
        error: "Choose a role from the list.",
      });
    }
    // An `undefined` filter would match every row.
    for (const bad of [undefined, null, 7, {}, { not: "" }, "unknown"]) {
      expect(await cancelInvitation(hostile(bad))).toEqual({ error: INVALID });
      expect(await changeTeamRole(hostile(bad), "OWNER")).toEqual({ error: NOT_ON_TEAM });
      expect(await removeTeamMember(hostile(bad))).toEqual({ error: NOT_ON_TEAM });
    }

    expect(await prisma.platformInvitation.count({ where: { email } })).toBe(0);
    expect(await prisma.platformInvitation.count({ where: { id: pending.id } })).toBe(1);
    await expect(userByEmail(target.email)).resolves.toMatchObject({
      platformRole: "SUPPORT",
      platformRemovedAt: null,
    });
    await expect(userByEmail(owner.email)).resolves.toMatchObject({ platformRemovedAt: null });
  });

  it("inviting again replaces the token", async () => {
    await signInAs("OWNER");
    const email = address();
    const first = await invite(email, "SUPPORT");

    const second = await invite(email, "MANAGER");

    expect(second.token).not.toBe(first.token);
    expect(second.role).toBe("MANAGER");
    expect(await prisma.platformInvitation.count({ where: { email } })).toBe(1);
    jar.clear();
    expect(await acceptTeamInvite(first.token, acceptForm())).toEqual({ error: INVALID });
    await accept(second.token);
    await expect(userByEmail(email)).resolves.toMatchObject({ platformRole: "MANAGER" });
  });

  it("two invitations at once to one address leave one open", async () => {
    const owner = await signInAs("OWNER");
    const caller = { id: owner.id, email: owner.email, platformRole: "OWNER" as const };

    for (let round = 0; round < 5; round++) {
      const email = address();
      callers.push(caller, caller);

      await Promise.all([inviteTeamMember(email, "SUPPORT"), inviteTeamMember(email, "MANAGER")]);

      expect(await prisma.platformInvitation.count({ where: { email } })).toBe(1);
    }
  });

  it("a cancelled or expired link is refused", async () => {
    const owner = await signInAs("OWNER");
    const cancelled = await invite(address());
    const expired = await invite(address());
    await prisma.platformInvitation.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect(await cancelInvitation(cancelled.id)).toEqual({});
    expect((await listTeam()).invitations.find((i) => i.id === expired.id)?.expired).toBe(true);
    jar.clear();
    for (const token of [cancelled.token, expired.token, "unknown", undefined as never]) {
      expect(await acceptTeamInvite(token, acceptForm())).toEqual({ error: INVALID });
    }

    expect(
      await prisma.user.count({ where: { email: { in: [cancelled.email, expired.email] } } }),
    ).toBe(0);
    expect(jar.size).toBe(0);
    expect(await prisma.platformInvitation.count({ where: { id: cancelled.id } })).toBe(0);
    // Cancelling twice says so.
    await signIn(owner);
    expect(await cancelInvitation(cancelled.id)).toEqual({ error: INVALID });
  });

  it("an email with a customer account cannot be invited", async () => {
    const { owner: customer } = await makeOrg();
    const colleague = await person("MANAGER");
    await signInAs("OWNER");

    expect(await inviteTeamMember(customer.email.toUpperCase(), "SUPPORT")).toEqual({
      error: "That email already has a customer account.",
    });
    expect(await inviteTeamMember(colleague.email, "OWNER")).toEqual({
      error: "That person is already on the team.",
    });

    const emails = [customer.email, colleague.email];
    expect(await prisma.platformInvitation.count({ where: { email: { in: emails } } })).toBe(0);
    expect(await prisma.outboundEmail.count({ where: { to: { in: emails } } })).toBe(0);
  });

  it("nor accepted if the account appeared meanwhile", async () => {
    await signInAs("OWNER");
    const invitation = await invite(address(), "OWNER");
    const hashedPassword = await hashPassword("a-customer-password");
    await prisma.user.create({ data: { email: invitation.email, hashedPassword } });
    jar.clear();

    expect(await acceptTeamInvite(invitation.token, acceptForm())).toEqual({
      error: "That email already has a customer account.",
    });

    await expect(userByEmail(invitation.email)).resolves.toMatchObject({
      platformRole: null,
      hashedPassword,
    });
    expect(jar.size).toBe(0);
  });
});

describe("accepting", () => {
  it("accept creates the account with the role and signs in", async () => {
    await signInAs("OWNER");
    const invitation = await invite(address(), "MANAGER");
    jar.clear();

    for (const [data, error] of [
      [acceptForm("New Person", "elevenchars"), "Use at least 12 characters."],
      [acceptForm(""), "Enter your name."],
    ] as const) {
      expect(await acceptTeamInvite(invitation.token, data)).toEqual({ error });
    }
    expect(await prisma.user.count({ where: { email: invitation.email } })).toBe(0);

    await accept(invitation.token);

    const user = await userByEmail(invitation.email);
    expect(user).toMatchObject({
      name: "New Person",
      platformRole: "MANAGER",
      platformRemovedAt: null,
      mustResetPassword: false,
    });
    expect(user.emailVerified).not.toBeNull();
    expect(await verifyPassword(PASSWORD, user.hashedPassword!)).toBe(true);
    const session = await prisma.session.findUniqueOrThrow({
      where: { sessionToken: jar.get(SESSION_COOKIE) },
    });
    expect(session.userId).toBe(user.id);
    // The link works once.
    expect(await acceptTeamInvite(invitation.token, acceptForm())).toEqual({ error: INVALID });
  });

  it("two accepts of one link at once make one account", async () => {
    await signInAs("OWNER");
    const invitation = await invite(address());
    jar.clear();

    const results = await Promise.all(
      [1, 2].map(() =>
        acceptTeamInvite(invitation.token, acceptForm()).catch((err: Error) => err.message),
      ),
    );

    expect(results).toContain("REDIRECT:/admin");
    expect(results).toContainEqual({ error: INVALID });
    const user = await userByEmail(invitation.email);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("an invite resent while the link is accepted leaves one or the other", async () => {
    const owner = await signInAs("OWNER");
    const caller = { id: owner.id, email: owner.email, platformRole: "OWNER" as const };

    // Each round starts the accept's transaction a little later than the invite.
    for (let delay = 0; delay < 30; delay += 2) {
      await signIn(owner);
      const invitation = await invite(address());
      jar.clear();
      let resent: Promise<{ error?: string }> | undefined;
      meanwhile.hash = async () => {
        meanwhile.hash = undefined;
        callers.push(caller);
        resent = inviteTeamMember(invitation.email, "SUPPORT");
        await new Promise((resolve) => setTimeout(resolve, delay));
      };

      const accepted = await acceptTeamInvite(invitation.token, acceptForm()).catch(
        (err: Error) => err.message,
      );

      const outcome = {
        accepted,
        resent: await resent,
        accounts: await prisma.user.count({ where: { email: invitation.email } }),
        open: await prisma.platformInvitation.count({
          where: { email: invitation.email, acceptedAt: null },
        }),
      };
      expect([
        // The accept came first: there is nobody left to invite.
        {
          accepted: "REDIRECT:/admin",
          resent: { error: "That person is already on the team." },
          accounts: 1,
          open: 0,
        },
        // The invite came first: the old link is dead and the new one is live.
        { accepted: { error: INVALID }, resent: {}, accounts: 0, open: 1 },
      ]).toContainEqual(outcome);
    }
  }, 60_000);

  it("signs the new person in cleanly over an Owner's browser and visit", async () => {
    const owner = await signInAs("OWNER");
    const invitation = await invite(address());
    const { org } = await makeOrg();
    jar.set(SUPPORT_ORG_COOKIE, org.id);
    const ownersToken = jar.get(SESSION_COOKIE)!;

    await expect(acceptTeamInvite(invitation.token, acceptForm())).rejects.toThrow(
      "REDIRECT:/admin",
    );

    const user = await userByEmail(invitation.email);
    expect(jar.has(SUPPORT_ORG_COOKIE)).toBe(false);
    expect(jar.get(SESSION_COOKIE)).not.toBe(ownersToken);
    const session = await prisma.session.findUniqueOrThrow({
      where: { sessionToken: jar.get(SESSION_COOKIE) },
    });
    expect(session.userId).toBe(user.id);
    expect(await prisma.session.count({ where: { sessionToken: ownersToken } })).toBe(0);
    // The Owner's visit ends on the customer's record, under the Owner.
    await expect(
      prisma.auditLog.findMany({ where: { organizationId: org.id }, select: { action: true, actorId: true } }),
    ).resolves.toEqual([{ action: "support.leave", actorId: owner.id }]);
  });

  it("a removed person invited again is restored", async () => {
    const owner = await signInAs("OWNER");
    const invitation = await invite(address(), "MANAGER");
    await accept(invitation.token);
    const before = await userByEmail(invitation.email);
    await signIn(owner);
    expect(await removeTeamMember(before.id)).toEqual({});
    // A session or reset link made as the removal happened must not come back to life.
    await createCredentialsSession(before.id);
    await prisma.verificationToken.create({
      data: {
        identifier: `pwreset:${before.email}`,
        token: randomUUID(),
        expires: new Date(Date.now() + 60_000),
      },
    });

    const again = await invite(invitation.email, "SUPPORT");
    await accept(again.token, acceptForm("Back Again", "a-different-password"));

    const after = await userByEmail(invitation.email);
    expect(after).toMatchObject({
      id: before.id,
      name: "Back Again",
      platformRole: "SUPPORT",
      platformRemovedAt: null,
    });
    expect(await verifyPassword("a-different-password", after.hashedPassword!)).toBe(true);
    expect(await verifyPassword(PASSWORD, after.hashedPassword!)).toBe(false);
    await expect(prisma.session.findMany({ where: { userId: after.id } })).resolves.toMatchObject([
      { sessionToken: jar.get(SESSION_COOKIE) },
    ]);
    expect(
      await prisma.verificationToken.count({ where: { identifier: `pwreset:${after.email}` } }),
    ).toBe(0);
  });
});

describe("removing", () => {
  const signInFields = (email: string) => form({ email, password: PASSWORD });

  async function removedMember() {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER", { hashedPassword: await hashPassword(PASSWORD) });
    await createCredentialsSession(member.id);
    await createCredentialsSession(member.id);
    await requestPasswordReset(form({ email: member.email }));
    const { token } = await prisma.verificationToken.findFirstOrThrow({
      where: { identifier: `pwreset:${member.email}` },
    });
    sendMail.mockClear();

    expect(await removeTeamMember(member.id)).toEqual({});
    return { owner, member, token };
  }

  it("removal ends every session and reset link", async () => {
    const { member, token } = await removedMember();

    const user = await userByEmail(member.email);
    expect(user.platformRemovedAt).not.toBeNull();
    expect(user).toMatchObject({ platformRole: "MANAGER", hashedPassword: null });
    expect(await prisma.session.count({ where: { userId: member.id } })).toBe(0);
    expect(
      await prisma.verificationToken.count({ where: { identifier: `pwreset:${member.email}` } }),
    ).toBe(0);

    jar.clear();
    await expect(signInWithPassword(signInFields(member.email))).resolves.toEqual({
      error: "That email or password is not correct.",
    });
    await requestPasswordReset(form({ email: member.email }));
    expect(sendMail).not.toHaveBeenCalled();
    expect(
      await prisma.verificationToken.count({ where: { identifier: `pwreset:${member.email}` } }),
    ).toBe(0);
    await expect(
      resetPassword(form({ token, email: member.email, password: "a-different-password" })),
    ).resolves.toEqual({ error: "That reset link is invalid or has expired." });
    expect(jar.size).toBe(0);
  });

  it("a sign-in under way when the removal commits gets no access", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER", { hashedPassword: await hashPassword(PASSWORD) });
    const { org } = await makeOrg();
    await prisma.membership.create({
      data: { userId: member.id, organizationId: org.id, role: "ADMIN" },
    });
    jar.clear();
    meanwhile.verify = async () => {
      callers.push({ id: owner.id, email: owner.email, platformRole: "OWNER" });
      expect(await removeTeamMember(member.id)).toEqual({});
    };

    await expect(signInWithPassword(signInFields(member.email))).rejects.toThrow(
      "REDIRECT:/dashboard",
    );

    // The sign-in went through and left a session, which counts for nothing.
    expect(await prisma.session.count({ where: { userId: member.id } })).toBe(1);
    await expect(getServerAuth()).resolves.toBeNull();
    await expect(requireUser()).rejects.toThrow("Please sign in to continue.");
  });

  // What something under way during the removal could leave behind.
  it("a removed person has no way in, even with a password or a reset link left", async () => {
    const { member } = await removedMember();
    const token = randomUUID();
    await prisma.verificationToken.create({
      data: { identifier: `pwreset:${member.email}`, token, expires: new Date(Date.now() + 60_000) },
    });
    jar.clear();

    await expect(
      resetPassword(form({ token, email: member.email, password: "a-different-password" })),
    ).resolves.toEqual({ error: "That reset link is invalid or has expired." });
    await expect(userByEmail(member.email)).resolves.toMatchObject({ hashedPassword: null });

    await prisma.user.update({
      where: { id: member.id },
      data: { hashedPassword: await hashPassword(PASSWORD) },
    });
    await expect(signInWithPassword(signInFields(member.email))).resolves.toEqual({
      error: "That email or password is not correct.",
    });
    expect(jar.size).toBe(0);
    expect(await prisma.session.count({ where: { userId: member.id } })).toBe(0);
  });

  it("removing twice says they are not on the team", async () => {
    const { member } = await removedMember();

    expect(await removeTeamMember(member.id)).toEqual({ error: NOT_ON_TEAM });
    expect(await changeTeamRole(member.id, "OWNER")).toEqual({ error: NOT_ON_TEAM });
  });

  it("ends an open visit on the customer's record", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("SUPPORT");
    const { org: inside } = await makeOrg();
    const { org: left } = await makeOrg();
    const log = (organizationId: string, action: string, at: number) =>
      prisma.auditLog.create({
        data: {
          organizationId,
          actorType: "USER",
          actorId: member.id,
          action,
          targetType: "Organization",
          targetId: organizationId,
          createdAt: new Date(Date.now() - at),
        },
      });
    await log(inside.id, "support.open", 3000);
    await log(left.id, "support.open", 2000);
    await log(left.id, "support.leave", 1000);
    const actions = async (organizationId: string) =>
      (
        await prisma.auditLog.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" } })
      ).map((row) => `${row.action} ${row.actorId}`);

    await signIn(owner);
    expect(await removeTeamMember(member.id)).toEqual({});

    expect(await actions(inside.id)).toEqual([
      `support.open ${member.id}`,
      `support.leave ${member.id}`,
    ]);
    expect(await actions(left.id)).toEqual([
      `support.open ${member.id}`,
      `support.leave ${member.id}`,
    ]);
  });

  it("a removed person still reads as LyneSign support", async () => {
    const { member } = await removedMember();
    const { org } = await makeOrg();

    expect((await supportActorIds(org.id, [member.id])).has(member.id)).toBe(true);
  });

  // Every Owner sees every link, so none may outlive an Owner who goes.
  it.each(["removed", "demoted"] as const)(
    "every open invitation is cancelled when an Owner is %s",
    async (how) => {
      const owner = await signInAs("OWNER");
      const other = await signInAs("OWNER");
      const theirs = await invite(address(), "OWNER");
      await signIn(owner);
      const another = await invite(address(), "OWNER");

      expect(
        await (how === "removed" ? removeTeamMember(other.id) : changeTeamRole(other.id, "MANAGER")),
      ).toEqual({});

      jar.clear();
      for (const { token, email } of [theirs, another]) {
        expect(await acceptTeamInvite(token, acceptForm())).toEqual({ error: INVALID });
        expect(await prisma.user.count({ where: { email } })).toBe(0);
      }
      // Invitations other tests left open are cancelled and logged with them.
      expect(
        (await entries(owner.id))
          .filter((entry) => entry.action === "team.invite.cancel")
          .map((entry) => entry.targetId),
      ).toEqual(expect.arrayContaining([theirs.id, another.id]));
    },
  );

  it("removing someone cancels an invitation addressed to them, and no other", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const other = await invite(address());
    // As an invite that crossed their accept would have left it.
    const leftOver = await prisma.platformInvitation.create({
      data: {
        email: member.email,
        role: "OWNER",
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        invitedByUserId: owner.id,
      },
    });

    expect(await removeTeamMember(member.id)).toEqual({});

    jar.clear();
    expect(await acceptTeamInvite(leftOver.token, acceptForm())).toEqual({ error: INVALID });
    await expect(userByEmail(member.email)).resolves.toMatchObject({
      platformRemovedAt: expect.any(Date),
    });
    await accept(other.token);
  });
});

// A visit lets a Manager invite their own address into a customer's account.
describe("customer invitations a removed person sent", () => {
  /** Sends a customer invitation as the Users page would during `sender`'s visit. */
  async function customerInvite(organizationId: string, sender: { id: string }, email: string) {
    const invitation = await prisma.invitation.create({
      data: {
        organizationId,
        email,
        role: "ADMIN",
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        invitedByUserId: sender.id,
      },
    });
    await prisma.auditLog.create({
      data: {
        organizationId,
        actorType: "USER",
        actorId: sender.id,
        action: "member.invite",
        targetType: "Invitation",
        metadata: { email, role: "ADMIN" },
      },
    });
    return invitation;
  }
  const join = async (invitation: { token: string }) => {
    jar.clear();
    await expect(acceptInvite(invitation.token, acceptForm())).rejects.toThrow("REDIRECT:/dashboard");
  };

  it("cancels the open ones and no other", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org, owner: customer } = await makeOrg();
    const theirs = await customerInvite(org.id, member, address("private"));
    const customers = await customerInvite(org.id, customer, address("staff"));

    await signIn(owner);
    await removeTeamMember(member.id);

    expect(await prisma.invitation.findUnique({ where: { id: theirs.id } })).toBeNull();
    expect(await prisma.invitation.findUnique({ where: { id: customers.id } })).not.toBeNull();
    await expect(
      prisma.auditLog.findFirst({ where: { organizationId: org.id, action: "member.invite.cancel" } }),
    ).resolves.toMatchObject({ actorId: owner.id, targetId: theirs.id });
    jar.clear();
    expect(await acceptInvite(theirs.token, acceptForm())).toEqual({ error: INVALID });
  });

  it("answers who they invited and what access each has now", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    const [joined, waiting] = [address("a"), address("b")];
    await join(await customerInvite(org.id, member, joined));
    await customerInvite(org.id, member, waiting);

    await signIn(owner);
    const at = { organizationId: org.id, organization: "Test Org", pending: false, via: null };
    expect(await removeTeamMember(member.id)).toEqual({
      invited: [
        { email: joined, role: "ADMIN", ...at },
        { email: waiting, role: null, ...at },
      ],
    });
  });

  it("can be read again, with the access each has by then", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    const joined = address("a");
    await join(await customerInvite(org.id, member, joined));
    await signIn(owner);
    await removeTeamMember(member.id);
    const account = await userByEmail(joined);
    await prisma.membership.deleteMany({ where: { userId: account.id } });

    expect((await listTeam()).removed).toContainEqual({
      userId: member.id,
      name: member.name,
      email: member.email,
    });
    expect(await listInvitedCustomers(member.id)).toEqual({
      invited: [expect.objectContaining({ email: joined, role: null })],
    });
    expect(await listInvitedCustomers("nobody")).toEqual({ error: NOT_ON_TEAM });
  });

  // An address of their own can invite a second one.
  it("follows the addresses that the invited accounts invited", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org, owner: customer } = await makeOrg();
    const [first, second, third] = [address("1"), address("2"), address("3")];
    await join(await customerInvite(org.id, member, first));
    await join(await customerInvite(org.id, await userByEmail(first), second));
    await customerInvite(org.id, await userByEmail(second), third);
    const unrelated = await customerInvite(org.id, customer, address("staff"));

    await signIn(owner);
    const { invited } = await removeTeamMember(member.id);

    expect(invited?.map(({ email, role, pending, via }) => ({ email, role, pending, via }))).toEqual([
      { email: first, role: "ADMIN", pending: false, via: null },
      { email: second, role: "ADMIN", pending: false, via: first },
      { email: third, role: null, pending: true, via: second },
    ]);
    expect(invited?.map((entry) => entry.email)).not.toContain(unrelated.email);
  });

  it("says when an invitation a customer sent again is still open", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org, owner: customer } = await makeOrg();
    const sent = await customerInvite(org.id, member, address("again"));
    await prisma.invitation.update({ where: { id: sent.id }, data: { invitedByUserId: customer.id } });

    await signIn(owner);
    expect(await removeTeamMember(member.id)).toEqual({
      invited: [expect.objectContaining({ email: sent.email, role: null, pending: true })],
    });
  });

  it("lists an accepted invitation even when its log entry was never written", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    const sent = await customerInvite(org.id, member, address("unlogged"));
    await prisma.auditLog.deleteMany({ where: { actorId: member.id } });
    await join(sent);

    await signIn(owner);
    expect(await removeTeamMember(member.id)).toEqual({
      invited: [expect.objectContaining({ email: sent.email, role: "ADMIN" })],
    });
  });

  it("is refused when the sender is removed while it is being accepted", async () => {
    await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    const sent = await customerInvite(org.id, member, address("racing"));
    meanwhile.hash = async () => {
      meanwhile.hash = undefined;
      await prisma.user.update({ where: { id: member.id }, data: { platformRemovedAt: new Date() } });
    };

    jar.clear();
    expect(await acceptInvite(sent.token, acceptForm())).toEqual({ error: INVALID });
    expect(
      await prisma.membership.count({ where: { organizationId: org.id, user: { email: sent.email } } }),
    ).toBe(0);
  });

  it("does not come back when the sender is restored", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    await removeTeamMember(member.id);
    const late = await customerInvite(org.id, member, address("late"));
    await signIn(owner);
    await accept((await invite(member.email)).token);

    expect(await prisma.invitation.findUnique({ where: { id: late.id } })).toBeNull();
  });

  // Beyond the database's limit on parameters in one statement.
  it("lists more addresses than one query can name", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    await prisma.auditLog.createMany({
      data: Array.from({ length: 40_000 }, (_, i) => ({
        organizationId: org.id,
        actorType: "USER" as const,
        actorId: member.id,
        action: "member.invite",
        targetType: "Invitation",
        metadata: { email: `flood-${i}-${member.id}@example.test` },
      })),
    });

    await signIn(owner);
    expect((await removeTeamMember(member.id)).invited).toHaveLength(40_000);
  }, 60_000);

  // More would outlast the transaction if each were handled by itself.
  it("does not stop a removal, however many there are", async () => {
    const owner = await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    await prisma.invitation.createMany({
      data: Array.from({ length: 5000 }, () => ({
        organizationId: org.id,
        email: address("many"),
        role: "VIEWER" as const,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
        invitedByUserId: member.id,
      })),
    });

    await signIn(owner);
    expect(await removeTeamMember(member.id)).toEqual({});

    expect(await prisma.invitation.count({ where: { invitedByUserId: member.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { organizationId: org.id, action: "member.invite.cancel" } }),
    ).toBe(5000);
  }, 30_000);

  // An invite under way while the removal commits.
  it("cannot be accepted once its sender is removed", async () => {
    await signInAs("OWNER");
    const member = await person("MANAGER");
    const { org } = await makeOrg();
    await removeTeamMember(member.id);
    const late = await customerInvite(org.id, member, address("late"));

    jar.clear();
    expect(await acceptInvite(late.token, acceptForm())).toEqual({ error: INVALID });
    expect(await prisma.user.count({ where: { email: late.email } })).toBe(0);
  });
});

describe("the last Owner", () => {
  it("the last owner cannot be demoted or removed", async () => {
    const owner = await signInAs("OWNER");

    for (const role of ["MANAGER", "SUPPORT"] as const) {
      expect(await changeTeamRole(owner.id, role)).toEqual({ error: LAST_OWNER });
    }
    expect(await removeTeamMember(owner.id)).toEqual({ error: LAST_OWNER });

    await expect(userByEmail(owner.email)).resolves.toMatchObject({
      platformRole: "OWNER",
      platformRemovedAt: null,
    });
    // Keeping the role is no change at all.
    expect(await changeTeamRole(owner.id, "OWNER")).toEqual({});
    expect(await entries(owner.id)).toEqual([]);
  });

  it("nobody removes themselves", async () => {
    await signInAs("OWNER");
    const owner = await signInAs("OWNER");

    expect(await removeTeamMember(owner.id)).toEqual({ error: "You cannot remove yourself." });

    await expect(userByEmail(owner.email)).resolves.toMatchObject({ platformRemovedAt: null });
  });

  it("an Owner steps down when there is another", async () => {
    await signInAs("OWNER");
    const owner = await signInAs("OWNER");

    expect(await changeTeamRole(owner.id, "SUPPORT")).toEqual({});

    await expect(listTeam()).rejects.toThrow("NOT_FOUND");
  });

  it.each([
    ["demoting", (id: string) => changeTeamRole(id, "MANAGER")],
    ["removing", (id: string) => removeTeamMember(id)],
  ] as const)("two owners %s each other at once leaves one", async (_, act) => {
    for (let round = 0; round < 5; round++) {
      await prisma.user.updateMany({
        where: { platformRole: "OWNER", platformRemovedAt: null },
        data: { platformRemovedAt: new Date() },
      });
      const [a, b] = [await person("OWNER"), await person("OWNER")];
      callers.push(
        { id: a.id, email: a.email, platformRole: "OWNER" },
        { id: b.id, email: b.email, platformRole: "OWNER" },
      );

      const results = await Promise.all(
        [act(b.id), act(a.id)].map((call) => call.catch((err: Error) => err.message)),
      );

      expect(results).toContainEqual({});
      expect(results).toContain("NOT_FOUND");
      expect(
        await prisma.user.count({ where: { platformRole: "OWNER", platformRemovedAt: null } }),
      ).toBe(1);
    }
  });
});

describe("team accounts stay apart from customer accounts", () => {
  const present = null;
  const removed = new Date();

  it.each([present, removed])(
    "a team email cannot be invited to or accept a customer invitation (removed: %s)",
    async (platformRemovedAt) => {
      const member = await person("SUPPORT", { platformRemovedAt });
      const { org, owner } = await makeOrg();
      await signIn(owner);

      expect(
        await inviteMember(org.id, form({ email: member.email.toUpperCase(), role: "VIEWER" })),
      ).toEqual({ error: "That email cannot be invited." });
      expect(await prisma.invitation.count({ where: { organizationId: org.id } })).toBe(0);

      const invitation = await prisma.invitation.create({
        data: {
          organizationId: org.id,
          email: member.email,
          role: "ADMIN",
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
          invitedByUserId: owner.id,
        },
      });
      jar.clear();

      expect(await acceptInvite(invitation.token, acceptForm())).toEqual({
        error: "That email cannot be invited.",
      });
      expect(await prisma.membership.count({ where: { userId: member.id } })).toBe(0);
      expect(await prisma.session.count({ where: { userId: member.id } })).toBe(0);
      expect(jar.size).toBe(0);
    },
  );
});

describe("the record", () => {
  it("each change writes a platform entry", async () => {
    const owner = await signInAs("OWNER");
    const dropped = await invite(address());
    await cancelInvitation(dropped.id);
    const invitation = await invite(address(), "SUPPORT");
    await accept(invitation.token);
    const member = await userByEmail(invitation.email);
    await signIn(owner);
    await changeTeamRole(member.id, "MANAGER");
    await removeTeamMember(member.id);

    expect(
      (await entries(owner.id)).map(({ action, targetType, targetId, metadata }) => ({
        action,
        targetType,
        targetId,
        metadata,
      })),
    ).toEqual([
      {
        action: "team.invite",
        targetType: "PlatformInvitation",
        targetId: dropped.id,
        metadata: { email: dropped.email, role: "SUPPORT" },
      },
      {
        action: "team.invite.cancel",
        targetType: "PlatformInvitation",
        targetId: dropped.id,
        metadata: { email: dropped.email, role: "SUPPORT" },
      },
      {
        action: "team.invite",
        targetType: "PlatformInvitation",
        targetId: invitation.id,
        metadata: { email: invitation.email, role: "SUPPORT" },
      },
      {
        action: "team.role",
        targetType: "User",
        targetId: member.id,
        metadata: { from: "SUPPORT", to: "MANAGER" },
      },
      {
        action: "team.remove",
        targetType: "User",
        targetId: member.id,
        metadata: { role: "MANAGER" },
      },
    ]);
    expect(await entries(member.id)).toMatchObject([
      {
        action: "team.accept",
        organizationId: null,
        targetType: "PlatformInvitation",
        targetId: invitation.id,
      },
    ]);
  });
});
