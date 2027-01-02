import type { ReactElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { assertCan } from "@/lib/rbac/can";
import type { Action } from "@/lib/rbac/policy";
import type { PlatformRole, Role } from "@prisma/client";

const ctx: {
  user: { id: string; email: string; platformRole: PlatformRole | null };
  supportVisit: boolean;
  organizationId: string;
  role: "MANAGER";
  actor: { kind: "user"; userId: string; role: Role };
  db: ReturnType<typeof forOrg>;
} = {
  user: { id: "", email: "", platformRole: null },
  supportVisit: false,
  organizationId: "",
  role: "MANAGER",
  actor: { kind: "user", userId: "u1", role: "MANAGER" },
  db: {} as never,
};
vi.mock("@/lib/auth/context", () => ({
  requireRole: async (action: Action) => {
    assertCan(ctx.actor, action);
    return ctx;
  },
  requireOrg: async () => ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

async function orgOnPlan(prefix: string, planKey: "TRIAL" | "GROWTH") {
  const org = await prisma.organization.create({
    data: { name: prefix, slug: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
  });
  await prisma.subscription.create({ data: { organizationId: org.id, planKey } });
  return org;
}

describe("createScreen", () => {
  it("creates a screen scoped to the active org and returns a pairing code", async () => {
    const org = await orgOnPlan("scr", "GROWTH");
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { createScreen } = await import("@/app/(app)/screens/actions");
    const fd = new FormData();
    fd.set("name", "Lobby Screen");
    fd.set("locationId", loc.id);
    const res = await createScreen(fd);

    expect(res.error).toBeUndefined();
    expect(res.pairingCode).toMatch(/^[A-Z2-9]{8}$/);
    const rows = await prisma.screen.findMany({
      where: { organizationId: org.id, name: "Lobby Screen" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("UNPAIRED");
    expect(rows[0]?.pairingCode).toBe(res.pairingCode);
  });

  it("enforces the TRIAL screen cap of 3", async () => {
    const org = await orgOnPlan("cap", "TRIAL");
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "Site" } });
    for (let i = 0; i < 3; i++) {
      await prisma.screen.create({
        data: { organizationId: org.id, locationId: loc.id, name: `S${i}`, status: "UNPAIRED" },
      });
    }
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { createScreen } = await import("@/app/(app)/screens/actions");
    const fd = new FormData();
    fd.set("name", "Fourth");
    fd.set("locationId", loc.id);
    const res = await createScreen(fd);

    expect(res.error).toMatch(/plan allows 3 screens/);
    expect(await prisma.screen.count({ where: { organizationId: org.id } })).toBe(3);
  });

  it("rejects a locationId from another organization and creates nothing", async () => {
    const other = await orgOnPlan("other", "GROWTH");
    const foreignLoc = await prisma.location.create({
      data: { organizationId: other.id, name: "Foreign Site" },
    });

    const org = await orgOnPlan("mine", "GROWTH");
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { createScreen } = await import("@/app/(app)/screens/actions");
    const fd = new FormData();
    fd.set("name", "Child Screen");
    fd.set("locationId", foreignLoc.id);
    const res = await createScreen(fd);

    expect(res.error).toBeTruthy();
    expect(await prisma.screen.count({ where: { organizationId: org.id } })).toBe(0);
  });
});

describe("setScreenContentSource", () => {
  async function screenFixture(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const loc = await prisma.location.create({
      data: { organizationId: org.id, name: "HQ" },
    });
    const screen = await prisma.screen.create({
      data: { organizationId: org.id, locationId: loc.id, name: "Wall", status: "UNPAIRED" },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    return { org, screen };
  }

  it("points the screen at a canvas and clears any playlist pointer", async () => {
    const { org, screen } = await screenFixture("csrc-canvas");
    const playlist = await prisma.playlist.create({
      data: { organizationId: org.id, name: "Loop" },
    });
    await prisma.screen.update({
      where: { id: screen.id },
      data: { playlistId: playlist.id },
    });
    const canvas = await prisma.canvas.create({
      data: { organizationId: org.id, name: "Lobby", width: 1920, height: 1080 },
    });

    const { setScreenContentSource } = await import("@/app/(app)/screens/actions");
    const res = await setScreenContentSource({
      screenId: screen.id,
      source: "canvas",
      canvasId: canvas.id,
    });

    expect(res).toEqual({ ok: true });
    const row = await prisma.screen.findUnique({ where: { id: screen.id } });
    expect(row?.canvasId).toBe(canvas.id);
    expect(row?.playlistId).toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: "screen.setContentSource", targetId: screen.id },
    });
    expect(audit).not.toBeNull();
  });

  it("points the screen at a playlist and clears any canvas pointer", async () => {
    const { org, screen } = await screenFixture("csrc-playlist");
    const canvas = await prisma.canvas.create({
      data: { organizationId: org.id, name: "Lobby", width: 1920, height: 1080 },
    });
    await prisma.screen.update({
      where: { id: screen.id },
      data: { canvasId: canvas.id },
    });
    const playlist = await prisma.playlist.create({
      data: { organizationId: org.id, name: "Loop" },
    });

    const { setScreenContentSource } = await import("@/app/(app)/screens/actions");
    const res = await setScreenContentSource({
      screenId: screen.id,
      source: "playlist",
      playlistId: playlist.id,
    });

    expect(res).toEqual({ ok: true });
    const row = await prisma.screen.findUnique({ where: { id: screen.id } });
    expect(row?.playlistId).toBe(playlist.id);
    expect(row?.canvasId).toBeNull();
  });

  it("clears both pointers when the source is none", async () => {
    const { org, screen } = await screenFixture("csrc-none");
    const canvas = await prisma.canvas.create({
      data: { organizationId: org.id, name: "Lobby", width: 1920, height: 1080 },
    });
    await prisma.screen.update({
      where: { id: screen.id },
      data: { canvasId: canvas.id },
    });

    const { setScreenContentSource } = await import("@/app/(app)/screens/actions");
    const res = await setScreenContentSource({ screenId: screen.id, source: "none" });

    expect(res).toEqual({ ok: true });
    const row = await prisma.screen.findUnique({ where: { id: screen.id } });
    expect(row?.playlistId).toBeNull();
    expect(row?.canvasId).toBeNull();
  });

  it("rejects a canvasId from another organization and leaves the screen unchanged", async () => {
    const other = await orgOnPlan("csrc-foreign", "GROWTH");
    const foreignCanvas = await prisma.canvas.create({
      data: { organizationId: other.id, name: "Theirs", width: 1920, height: 1080 },
    });
    const { screen } = await screenFixture("csrc-mine");

    const { setScreenContentSource } = await import("@/app/(app)/screens/actions");
    const res = await setScreenContentSource({
      screenId: screen.id,
      source: "canvas",
      canvasId: foreignCanvas.id,
    });

    expect("error" in res).toBe(true);
    const row = await prisma.screen.findUnique({ where: { id: screen.id } });
    expect(row?.canvasId).toBeNull();
    expect(row?.playlistId).toBeNull();
  });

  it("rejects a canvas source with no canvasId through the schema refine", async () => {
    const { screen } = await screenFixture("csrc-missing");

    const { setScreenContentSource } = await import("@/app/(app)/screens/actions");
    const res = await setScreenContentSource({ screenId: screen.id, source: "canvas" });

    expect("error" in res).toBe(true);
  });
});

describe("regeneratePairingCode", () => {
  async function pairedScreen(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const screen = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: loc.id,
        name: "Wall",
        status: "ONLINE",
        deviceTokenHash: `hash-${org.id}`,
      },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    return screen;
  }

  const stored = (id: string) => prisma.screen.findUniqueOrThrow({ where: { id } });

  it("unpairs the player of a screen no LyneSign Pi holds", async () => {
    const screen = await pairedScreen("regen");
    const { regeneratePairingCode } = await import("@/app/(app)/screens/actions");
    const res = await regeneratePairingCode(screen.id);

    expect(res.pairingCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(await stored(screen.id)).toMatchObject({
      pairingCode: res.pairingCode,
      status: "UNPAIRED",
      deviceTokenHash: null,
    });
  });

  it("leaves a LyneSign Pi playing until another device uses the code", async () => {
    const screen = await pairedScreen("regen-pi");
    await prisma.device.create({ data: { serial: `pi-${screen.id}`, screenId: screen.id } });
    const { regeneratePairingCode } = await import("@/app/(app)/screens/actions");
    const res = await regeneratePairingCode(screen.id);

    expect(res.pairingCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(await stored(screen.id)).toMatchObject({
      pairingCode: res.pairingCode,
      status: "ONLINE",
      deviceTokenHash: screen.deviceTokenHash,
    });
    expect(
      await prisma.auditLog.count({ where: { action: "screen.pair", targetId: screen.id } }),
    ).toBe(1);
  });
});

describe("setScreenBreaks", () => {
  async function screenFixture(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const screen = await prisma.screen.create({
      data: { organizationId: org.id, locationId: loc.id, name: "Wall" },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    ctx.actor = { kind: "user", userId: "u1", role: "CONTENT_MANAGER" };
    return { org, screen };
  }

  const enabled = async (id: string) =>
    (await prisma.screen.findUniqueOrThrow({ where: { id } })).breaksEnabled;

  async function set(screenId: string, on: boolean, pageOrganizationId = ctx.organizationId) {
    const { setScreenBreaks } = await import("@/app/(app)/screens/actions");
    return setScreenBreaks(pageOrganizationId, screenId, on);
  }

  it("switches breaks off and on again, and records each change", async () => {
    const { org, screen } = await screenFixture("brk");
    expect(await enabled(screen.id)).toBe(true);

    expect(await set(screen.id, false)).toEqual({});
    expect(await enabled(screen.id)).toBe(false);
    expect(await set(screen.id, true)).toEqual({});
    expect(await enabled(screen.id)).toBe(true);

    const entries = await prisma.auditLog.findMany({
      where: { organizationId: org.id, action: "screen.setBreaks", targetId: screen.id },
      orderBy: { createdAt: "asc" },
    });
    expect(entries.map((e) => e.metadata)).toEqual([{ enabled: false }, { enabled: true }]);
  });

  it("refuses a viewer", async () => {
    const { screen } = await screenFixture("brk-viewer");
    ctx.actor = { kind: "user", userId: "u1", role: "VIEWER" };

    await expect(set(screen.id, false)).rejects.toThrow(/permission/i);
    expect(await enabled(screen.id)).toBe(true);
  });

  it("refuses another organization's screen", async () => {
    const { screen: theirs } = await screenFixture("brk-theirs");
    await screenFixture("brk-mine");

    expect((await set(theirs.id, false)).error).toBeTruthy();
    expect(await enabled(theirs.id)).toBe(true);
  });

  it("refuses a page drawn for another organization", async () => {
    const { screen } = await screenFixture("brk-stale");

    expect((await set(screen.id, false, "other")).error).toBeTruthy();
    expect(await enabled(screen.id)).toBe(true);
  });

  it("refuses a screen id or a switch of the wrong type, changing nothing", async () => {
    const { screen } = await screenFixture("brk-types");

    // A dropped filter would match every screen of the organization.
    expect((await set(undefined as unknown as string, false)).error).toBeTruthy();
    expect((await set(screen.id, "no" as unknown as boolean)).error).toBeTruthy();
    expect(await enabled(screen.id)).toBe(true);
  });
});

describe("the trivia and network campaign switches of a screen", () => {
  async function fixture(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const screen = await prisma.screen.create({
      data: { organizationId: org.id, locationId: location.id, name: "Wall" },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    ctx.actor = { kind: "user", userId: "u1", role: "CONTENT_MANAGER" };
    return { org, screen };
  }

  /** Runs `act` as someone on LyneSign's team who opened the account. */
  async function visiting<T>(platformRole: PlatformRole, act: () => Promise<T>): Promise<T> {
    ctx.user.platformRole = platformRole;
    ctx.supportVisit = true;
    try {
      return await act();
    } finally {
      ctx.user.platformRole = null;
      ctx.supportVisit = false;
    }
  }

  const find = (id: string) => prisma.screen.findUniqueOrThrow({ where: { id } });
  const actions = () => import("@/app/(app)/screens/actions");
  const logged = async (organizationId: string, action: string) =>
    (
      await prisma.auditLog.findMany({
        where: { organizationId, action },
        orderBy: { createdAt: "asc" },
      })
    ).map((entry) => entry.metadata);

  it("switches trivia off and on again, leaving the weather, and records it", async () => {
    const { org, screen } = await fixture("trv");
    const { setScreenTrivia } = await actions();
    const set = (on: boolean) => setScreenTrivia(ctx.organizationId, screen.id, on);

    expect(await set(false)).toEqual({});
    expect(await find(screen.id)).toMatchObject({ triviaEnabled: false, breaksEnabled: true });
    expect(await set(true)).toEqual({});
    expect((await find(screen.id)).triviaEnabled).toBe(true);
    expect(await logged(org.id, "screen.setTrivia")).toEqual([
      { enabled: false },
      { enabled: true },
    ]);
  });

  it("refuses trivia to a viewer, and for another organization's screen", async () => {
    const { screen: theirs } = await fixture("trv-theirs");
    await fixture("trv-mine");
    const { setScreenTrivia } = await actions();

    expect((await setScreenTrivia(ctx.organizationId, theirs.id, false)).error).toBeTruthy();
    ctx.actor = { kind: "user", userId: "u1", role: "VIEWER" };
    await expect(setScreenTrivia(ctx.organizationId, theirs.id, false)).rejects.toThrow(
      /permission/i,
    );
    expect((await find(theirs.id)).triviaEnabled).toBe(true);
  });

  it.each(["OWNER", "MANAGER"] as const)(
    "lets a visiting %s switch network campaigns, and records it",
    async (role) => {
      const { org, screen } = await fixture(`net-${role}`);
      const { setScreenNetwork } = await actions();

      const result = await visiting(role, () =>
        setScreenNetwork(ctx.organizationId, screen.id, false),
      );

      expect(result).toEqual({});
      expect((await find(screen.id)).networkEnabled).toBe(false);
      expect(await logged(org.id, "screen.setNetwork")).toEqual([{ enabled: false }]);
    },
  );

  it("keeps network campaigns from a customer, and from a visiting Support", async () => {
    const { screen } = await fixture("net-refused");
    ctx.actor = { kind: "user", userId: "u1", role: "OWNER" };
    const { setScreenNetwork } = await actions();
    const set = () => setScreenNetwork(ctx.organizationId, screen.id, false);

    expect((await set()).error).toMatch(/LyneSign/);
    expect((await visiting("SUPPORT", set)).error).toMatch(/LyneSign/);
    // A team member outside a visit is a customer like any other.
    ctx.user.platformRole = "OWNER";
    expect((await set()).error).toMatch(/LyneSign/);
    ctx.user.platformRole = null;
    expect((await find(screen.id)).networkEnabled).toBe(true);
  });

  it.each([
    ["a customer", null, false],
    ["a visiting Owner", "OWNER", true],
    ["a visiting Support", "SUPPORT", false],
  ] as const)("offers the campaigns switch to %s: %s", async (_who, role, offered) => {
    const { screen } = await fixture(`page-${role}`);
    const { default: ScreenPage } = await import("@/app/(app)/screens/[id]/page");
    const { ScreenDetail } = await import("@/components/app/screens/screen-detail");
    const open = () => ScreenPage({ params: Promise.resolve({ id: screen.id }) });

    const page = (await (role ? visiting(role, open) : open())) as ReactElement<{
      children: ReactElement<{ canSwitchCampaigns?: boolean }>[];
    }>;

    const detail = page.props.children.find((child) => child?.type === ScreenDetail)!;
    expect(detail.props.canSwitchCampaigns).toBe(offered);
  });
});

describe("ScreensPage now playing", () => {
  it("names reported content from this organization only", async () => {
    const other = await orgOnPlan("np-other", "GROWTH");
    const foreign = await prisma.playlist.create({
      data: { organizationId: other.id, name: "Theirs" },
    });
    const org = await orgOnPlan("np-mine", "GROWTH");
    const loc = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const playlist = await prisma.playlist.create({
      data: { organizationId: org.id, name: "Loop", archivedAt: new Date() },
    });
    const rule = await prisma.scheduleRule.create({
      data: {
        organizationId: org.id,
        playlistId: playlist.id,
        daysOfWeek: [1],
        startMinute: 0,
        endMinute: 60,
      },
    });
    const reports = {
      A: { source: "playlist", playlistId: playlist.id },
      B: { source: "playlist", playlistId: foreign.id },
      C: { source: "schedule", scheduleRuleId: rule.id, playlistId: playlist.id },
      D: undefined,
    };
    for (const [name, nowPlaying] of Object.entries(reports)) {
      await prisma.screen.create({
        data: { organizationId: org.id, locationId: loc.id, name, nowPlaying },
      });
    }
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { default: ScreensPage } = await import("@/app/(app)/screens/page");
    const page = (await ScreensPage()) as ReactElement<{ children: ReactElement[] }>;
    const table = page.props.children[1] as ReactElement<{ rows: Array<{ nowPlaying: string | null }> }>;

    expect(table.props.rows.map((r) => r.nowPlaying)).toEqual([
      "Playlist: Loop",
      "Deleted content",
      "Schedule: Loop",
      null,
    ]);
  });
});

describe("setScreenHours", () => {
  const week = [null, [600, 1080], null, null, null, null, null];

  async function screen(timeZone = "America/Chicago") {
    const org = await orgOnPlan("hrs", "GROWTH");
    const loc = await prisma.location.create({
      data: { organizationId: org.id, name: "HQ", timeZone },
    });
    const row = await prisma.screen.create({
      data: { organizationId: org.id, locationId: loc.id, name: "Front" },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { setScreenHours } = await import("@/app/(app)/screens/actions");
    const hours = async () =>
      (await prisma.screen.findUniqueOrThrow({ where: { id: row.id } })).hours;
    return { org, row, hours, set: setScreenHours };
  }

  it("gives a screen hours of its own, and takes them away again", async () => {
    const { org, row, hours, set } = await screen();

    expect(await set(org.id, row.id, JSON.stringify(week))).toEqual({});
    expect(await hours()).toEqual(week);
    expect(await set(org.id, row.id, "")).toEqual({});
    expect(await hours()).toBeNull();
  });

  it("refuses hours that could never be followed, for want of a time zone", async () => {
    const { org, row, hours, set } = await screen("UTC");

    expect((await set(org.id, row.id, JSON.stringify(week))).error).toBe(
      "Give the location a ZIP code or time zone first, so that the hours can be followed.",
    );
    expect(await hours()).toBeNull();
    expect(await set(org.id, row.id, "")).toEqual({});
  });

  it("refuses hours it cannot read, another organization's screen and a viewer", async () => {
    const other = await screen();
    const { org, row, hours, set } = await screen();

    expect((await set(org.id, row.id, "[]")).error).toBe("Check the working hours.");
    expect((await set(org.id, row.id, undefined as never)).error).toBeTruthy();
    expect((await set(org.id, other.row.id, "")).error).toBe("That screen no longer exists.");
    ctx.actor.role = "VIEWER";
    await expect(set(org.id, row.id, "")).rejects.toThrow();
    ctx.actor.role = "MANAGER";
    expect(await hours()).toBeNull();
    expect(await other.hours()).toBeNull();
  });
});

describe("updateScreen", () => {
  async function fixture(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const place = (name: string, organizationId = org.id) =>
      prisma.location.create({ data: { organizationId, name } });
    const from = await place("Front");
    const to = await place("Back");
    const screen = await prisma.screen.create({
      data: { organizationId: org.id, locationId: from.id, name: "Wall", deviceTokenHash: from.id },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    ctx.actor = { kind: "user", userId: "u1", role: "CONTENT_MANAGER" };
    return { org, from, to, screen, place };
  }

  async function update(screenId: string, input: unknown, pageOrganizationId = ctx.organizationId) {
    const { updateScreen } = await import("@/app/(app)/screens/actions");
    return updateScreen(pageOrganizationId, screenId, input as { name: string; locationId: string });
  }

  const find = (id: string) => prisma.screen.findUniqueOrThrow({ where: { id } });

  it("renames a screen and moves it, keeping its player", async () => {
    const { from, to, screen } = await fixture("upd");

    expect(await update(screen.id, { name: " Window ", locationId: to.id })).toEqual({});
    expect(await find(screen.id)).toMatchObject({
      name: "Window",
      locationId: to.id,
      deviceTokenHash: from.id,
    });
    const audit = await prisma.auditLog.findFirst({
      where: { action: "screen.update", targetId: screen.id },
    });
    expect(audit).not.toBeNull();
  });

  it.each([
    [{ name: "", locationId: "x" }, /screen name/],
    [{ name: "Wall" }, /./],
    [null, /./],
  ])("refuses %j", async (input, message) => {
    const { from, screen } = await fixture("upd-bad");

    expect((await update(screen.id, input)).error).toMatch(message);
    expect(await find(screen.id)).toMatchObject({ name: "Wall", locationId: from.id });
  });

  it("refuses another organization's location", async () => {
    const { from, screen, place } = await fixture("upd-loc");
    const other = await orgOnPlan("upd-other", "GROWTH");
    const theirs = await place("Theirs", other.id);

    const result = await update(screen.id, { name: "Wall", locationId: theirs.id });

    expect(result.error).toMatch(/your organization/);
    expect((await find(screen.id)).locationId).toBe(from.id);
  });

  it("finds no screen of another organization", async () => {
    const { screen } = await fixture("upd-theirs");
    const mine = await fixture("upd-mine");

    const result = await update(screen.id, { name: "Taken", locationId: mine.to.id });

    expect(result.error).toMatch(/no longer exists/);
    expect((await find(screen.id)).name).toBe("Wall");
  });

  it("is refused to a viewer and to a page drawn for another organization", async () => {
    const { to, screen } = await fixture("upd-role");
    const input = { name: "Window", locationId: to.id };

    expect((await update(screen.id, input, "another")).error).toMatch(/another organization/);
    ctx.actor = { kind: "user", userId: "u1", role: "VIEWER" };
    await expect(update(screen.id, input)).rejects.toThrow(/permission/i);
    ctx.actor = { kind: "user", userId: "u1", role: "MANAGER" };
    expect((await find(screen.id)).name).toBe("Wall");
  });
});

describe("ScreensPage Pi ID", () => {
  it("names each screen's Pi by its tag, else its serial number, and no other customer's", async () => {
    const org = await orgOnPlan("pi", "GROWTH");
    const other = await orgOnPlan("pi-other", "GROWTH");
    const screenIn = async (organizationId: string, name: string, pi?: { tag: string | null }) => {
      const location = await prisma.location.create({ data: { organizationId, name: "HQ" } });
      const screen = await prisma.screen.create({
        data: { organizationId, locationId: location.id, name },
      });
      const serial = `serial-${screen.id}`;
      if (pi) await prisma.device.create({ data: { serial, tag: pi.tag, screenId: screen.id } });
      return serial;
    };
    await screenIn(org.id, "A tagged", { tag: `LS-${org.id}` });
    const serial = await screenIn(org.id, "B untagged", { tag: null });
    await screenIn(org.id, "C browser");
    await screenIn(other.id, "D theirs", { tag: `LS-${other.id}` });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);

    const { default: ScreensPage } = await import("@/app/(app)/screens/page");
    const page = (await ScreensPage()) as ReactElement<{ children: ReactElement[] }>;
    const table = page.props.children[1] as ReactElement<{
      rows: Array<{ name: string; piId: string | null }>;
    }>;

    expect(table.props.rows.map(({ name, piId }) => [name, piId])).toEqual([
      ["A tagged", `LS-${org.id}`],
      ["B untagged", serial],
      ["C browser", null],
    ]);
  });
});

describe("removeScreen", () => {
  async function fixture(prefix: string) {
    const org = await orgOnPlan(prefix, "TRIAL");
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const playlist = await prisma.playlist.create({ data: { organizationId: org.id, name: "Loop" } });
    const screen = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        name: "Wall",
        status: "ONLINE",
        deviceTokenHash: `token-${location.id}`,
        playlistId: playlist.id,
      },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    ctx.actor = { kind: "user", userId: "u1", role: "MANAGER" };
    return { org, location, playlist, screen };
  }

  async function remove(screenId: string, pageOrganizationId = ctx.organizationId) {
    const { removeScreen } = await import("@/app/(app)/screens/actions");
    return removeScreen(pageOrganizationId, screenId);
  }

  const find = (id: string) => prisma.screen.findUniqueOrThrow({ where: { id } });

  it("takes the screen away, disconnects its player and keeps what it played", async () => {
    const { org, playlist, screen } = await fixture("rm");
    const campaign = await prisma.campaign.create({
      data: {
        organizationId: org.id,
        name: "Sale",
        playlistId: playlist.id,
        startsAt: new Date("2026-01-01"),
        endsAt: new Date("2027-01-01"),
        screens: { create: { organizationId: org.id, screenId: screen.id } },
      },
    });
    await prisma.playbackEvent.create({
      data: {
        id: `play-${screen.id}`,
        organizationId: org.id,
        screenId: screen.id,
        source: "playlist",
        airedAt: new Date(),
        durationSeconds: 10,
      },
    });

    expect(await remove(screen.id)).toEqual({});

    expect(await find(screen.id)).toMatchObject({
      status: "UNPAIRED",
      deviceTokenHash: null,
      pairingCode: null,
      playlistId: null,
    });
    expect((await find(screen.id)).archivedAt).toBeInstanceOf(Date);
    expect(await forOrg(org.id).screen.findMany()).toEqual([]);
    expect(await forOrg(org.id).screen.count()).toBe(0);
    expect(await prisma.campaignScreen.count({ where: { campaignId: campaign.id } })).toBe(0);
    expect(await prisma.playbackEvent.count({ where: { screenId: screen.id } })).toBe(1);
    expect(
      await prisma.auditLog.findFirst({ where: { action: "screen.delete", targetId: screen.id } }),
    ).not.toBeNull();
  });

  it("frees the screen's place in the plan", async () => {
    const { org, location, screen } = await fixture("rm-plan");
    for (const name of ["B", "C"]) {
      await prisma.screen.create({
        data: { organizationId: org.id, locationId: location.id, name },
      });
    }
    await remove(screen.id);

    const { createScreen } = await import("@/app/(app)/screens/actions");
    const form = new FormData();
    form.set("name", "New");
    form.set("locationId", location.id);
    expect((await createScreen(form)).error).toBeUndefined();
  });

  it("leaves nothing to change once removed", async () => {
    const { location, screen } = await fixture("rm-after");
    await remove(screen.id);
    const actions = await import("@/app/(app)/screens/actions");

    expect((await remove(screen.id)).error).toMatch(/no longer exists/);
    const update = { name: "Back", locationId: location.id };
    expect((await actions.updateScreen(ctx.organizationId, screen.id, update)).error).toMatch(
      /no longer exists/,
    );
    expect((await actions.setScreenBreaks(ctx.organizationId, screen.id, false)).error).toMatch(
      /no longer exists/,
    );
    expect((await actions.regeneratePairingCode(screen.id)).error).toBeTruthy();
    expect((await find(screen.id)).pairingCode).toBeNull();
  });

  it("is refused while a Pi is on the screen", async () => {
    const { screen } = await fixture("rm-pi");
    await prisma.device.create({ data: { serial: `rm-${screen.id}`, screenId: screen.id } });

    expect((await remove(screen.id)).error).toMatch(/Pi is on this screen/);
    expect((await find(screen.id)).archivedAt).toBeNull();
  });

  it("is for managers, on the page's own organization and its own screens", async () => {
    const { screen } = await fixture("rm-role");

    expect((await remove(screen.id, "another")).error).toMatch(/another organization/);
    ctx.actor = { kind: "user", userId: "u1", role: "CONTENT_MANAGER" };
    await expect(remove(screen.id)).rejects.toThrow(/permission/i);
    await fixture("rm-other");
    expect((await remove(screen.id)).error).toMatch(/no longer exists/);
    expect((await find(screen.id)).archivedAt).toBeNull();
  });
});

describe("the screen's own page", () => {
  it("sends a removed screen, or another customer's, back to the list", async () => {
    const org = await orgOnPlan("own", "GROWTH");
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    const gone = await prisma.screen.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        name: "Gone",
        archivedAt: new Date(),
      },
    });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    const { default: ScreenPage } = await import("@/app/(app)/screens/[id]/page");

    for (const id of [gone.id, "no-such-screen"]) {
      await expect(ScreenPage({ params: Promise.resolve({ id }) })).rejects.toThrow("NEXT_REDIRECT");
    }
  });
});

describe("removal and what depends on it", () => {
  async function place(prefix: string) {
    const org = await orgOnPlan(prefix, "GROWTH");
    const location = await prisma.location.create({ data: { organizationId: org.id, name: "HQ" } });
    ctx.organizationId = org.id;
    ctx.db = forOrg(org.id);
    ctx.actor = { kind: "user", userId: "u1", role: "MANAGER" };
    const screen = (name: string) =>
      prisma.screen.create({ data: { organizationId: org.id, locationId: location.id, name } });
    return { org, location, screen };
  }

  it("retires the schedule rules left with nothing to play on, and no other", async () => {
    const { org, location, screen } = await place("rules");
    const playlist = await prisma.playlist.create({ data: { organizationId: org.id, name: "Loop" } });
    const [gone, kept] = [await screen("Gone"), await screen("Kept")];
    const rule = (screenIds: string[], locationIds: string[] = []) =>
      prisma.scheduleRule.create({
        data: {
          organizationId: org.id,
          playlistId: playlist.id,
          daysOfWeek: [1],
          startMinute: 0,
          endMinute: 60,
          screens: { create: screenIds.map((screenId) => ({ organizationId: org.id, screenId })) },
          locations: {
            create: locationIds.map((locationId) => ({ organizationId: org.id, locationId })),
          },
        },
      });
    const only = await rule([gone.id]);
    const both = await rule([gone.id, kept.id]);
    const there = await rule([gone.id], [location.id]);

    const { removeScreen } = await import("@/app/(app)/screens/actions");
    expect(await removeScreen(org.id, gone.id)).toEqual({});

    const rules = await prisma.scheduleRule.findMany({ where: { organizationId: org.id } });
    const live = rules.filter((r) => r.enabled && !r.archivedAt);
    expect(live.map((r) => r.id).sort()).toEqual([both.id, there.id].sort());
    // Kept, so that what it played still says which rule played it.
    expect(rules.find((r) => r.id === only.id)).toMatchObject({ enabled: false });
  });

  it("adds no screen to a location being removed at that moment", async () => {
    const { org, location } = await place("race");
    const { createScreen } = await import("@/app/(app)/screens/actions");
    const form = new FormData();
    form.set("name", "Late");
    form.set("locationId", location.id);
    let adding!: ReturnType<typeof createScreen>;

    await prisma.$transaction(
      async (tx) => {
        await tx.location.update({ where: { id: location.id }, data: { archivedAt: new Date() } });
        adding = createScreen(form);
        for (;;) {
          const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (waiting > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      },
      { timeout: 15_000 },
    );

    expect((await adding).error).toMatch(/location from your organization/);
    expect(await prisma.screen.count({ where: { organizationId: org.id } })).toBe(0);
  });
});
