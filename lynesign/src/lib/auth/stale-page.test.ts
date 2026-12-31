/**
 * A support visit and the active organization are each one cookie for the whole
 * browser, so a tab left open can outlive them. An action that creates something
 * out of nothing is told which organization its page was drawn for, and refuses
 * when the request now acts in another.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/db/root";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";
import { ACTIVE_ORG_COOKIE, SUPPORT_ORG_COOKIE } from "@/lib/auth/context";
import { createCanvas } from "@/app/(app)/canvas/actions";
import { createLocation } from "@/app/(app)/locations/actions";
import { createFolder, createWebContent, requestUpload } from "@/app/(app)/media/actions";
import { createPlaylist } from "@/app/(app)/playlists/actions";
import { inviteMember } from "@/app/(app)/users/actions";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));

const authState: { user: { id: string; email: string; platformRole: "OWNER" | null } | null } = { user: null };
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => (authState.user ? { user: authState.user } : null),
}));
vi.mock("@/lib/email", () => ({ queueMail: vi.fn(), sendMail: vi.fn(), invitationEmail: () => "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

const REFUSAL = { error: "This page was opened for another organization. Reload it and try again." };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

/** Every guarded action, submitted by a page drawn for `pageOrg`, and what it creates. */
const actions: [string, (pageOrg: string) => Promise<object>, (organizationId: string) => Promise<number>][] = [
  [
    "requestUpload",
    (pageOrg) =>
      requestUpload(pageOrg, { filename: "a.png", mimeType: "image/png", sizeBytes: 10 }),
    (organizationId) => prisma.mediaAsset.count({ where: { organizationId } }),
  ],
  [
    "createFolder",
    (pageOrg) => createFolder(pageOrg, { name: "Menus" }),
    (organizationId) => prisma.mediaFolder.count({ where: { organizationId } }),
  ],
  [
    "createWebContent",
    (pageOrg) => createWebContent(pageOrg, { name: "Menu", url: "https://example.test/" }),
    (organizationId) => prisma.mediaAsset.count({ where: { organizationId } }),
  ],
  [
    "createPlaylist",
    (pageOrg) => createPlaylist(pageOrg, { name: "Lobby" }),
    (organizationId) => prisma.playlist.count({ where: { organizationId } }),
  ],
  [
    "createCanvas",
    // The action redirects to the new canvas once it exists.
    (pageOrg) =>
      createCanvas(pageOrg, { name: "Wall", width: 1920, height: 1080 }).catch((err: Error) => {
        if (!err.message.startsWith("REDIRECT:/canvas/")) throw err;
        return {};
      }),
    (organizationId) => prisma.canvas.count({ where: { organizationId } }),
  ],
  [
    "createLocation",
    (pageOrg) => createLocation(pageOrg, form({ name: "Lobby", region: "outside", timeZone: "Europe/London" })),
    (organizationId) => prisma.location.count({ where: { organizationId } }),
  ],
  [
    "inviteMember",
    (pageOrg) => inviteMember(pageOrg, form({ email: "new@example.test", role: "VIEWER" })),
    (organizationId) => prisma.invitation.count({ where: { organizationId } }),
  ],
];

/** Two customers, and a platform admin whose visit is now to the second. */
async function visitSwitched() {
  const { org: drawnFor } = await makeOrg({ subscription: { planKey: "GROWTH", status: "ACTIVE" } });
  const { org: open } = await makeOrg({ subscription: { planKey: "GROWTH", status: "ACTIVE" } });
  const admin = await prisma.user.create({
    data: { email: `admin-${crypto.randomUUID()}@example.test`, platformRole: "OWNER" },
  });
  authState.user = { id: admin.id, email: admin.email, platformRole: "OWNER" };
  jar.set(SUPPORT_ORG_COOKIE, open.id);
  return { drawnFor, open };
}

/** Activity entries, which every one of these actions writes when it goes through. */
const entries = (organizationId: string) => prisma.auditLog.count({ where: { organizationId } });

beforeAll(seedPlans);
beforeEach(() => {
  jar.clear();
  authState.user = null;
});

describe.each(actions)("%s", (_name, submit, created) => {
  it("refuses a page drawn for another organization and writes nothing", async () => {
    const { drawnFor, open } = await visitSwitched();

    await expect(submit(drawnFor.id)).resolves.toEqual(REFUSAL);

    for (const { id } of [drawnFor, open]) {
      expect(await created(id)).toBe(0);
      expect(await entries(id)).toBe(0);
    }
  });

  it("goes through from a page drawn for the open organization", async () => {
    const { drawnFor, open } = await visitSwitched();

    await expect(submit(open.id)).resolves.not.toHaveProperty("error");

    expect(await created(open.id)).toBe(1);
    expect(await created(drawnFor.id)).toBe(0);
  });
});

describe("a member of two organizations", () => {
  it("is refused from a tab left on the one they switched away from", async () => {
    const { org: first, owner } = await makeOrg();
    const { org: second } = await makeOrg();
    await prisma.membership.create({
      data: { userId: owner.id, organizationId: second.id, role: "OWNER" },
    });
    authState.user = { id: owner.id, email: owner.email, platformRole: null };
    jar.set(ACTIVE_ORG_COOKIE, second.id);

    await expect(createPlaylist(first.id, { name: "Lobby" })).resolves.toEqual(REFUSAL);

    expect(await prisma.playlist.count({ where: { organizationId: { in: [first.id, second.id] } } })).toBe(0);
  });
});
