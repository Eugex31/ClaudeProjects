"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";

import { platformCan } from "@/lib/platform/permissions";
import { requireRole } from "@/lib/auth/context";
import { stalePage } from "@/lib/auth/stale-page";
import { withOrgTransaction } from "@/lib/db/tenant";
import { assertCanAddScreen } from "@/lib/plan-limits";
import { PlanLimitError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { realTimeZone } from "@/lib/devices/timing";
import { BAD_HOURS, hoursColumn, NO_CLOCK } from "@/lib/hours/column";
import { generatePairingCode } from "@/lib/pairing";
import { retireRulesWithoutTargets, holdLocation, holdScreen } from "@/lib/removal";
import { screenSchema } from "@/lib/validation/screens";
import { setScreenContentSourceSchema } from "@/lib/validation/canvas";

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * Creates a screen in the caller's active organization, provisioned `UNPAIRED`
 * with a fresh pairing code.
 *
 * Gated by `requireRole("screen.create")` before anything else. The submitted
 * `locationId` must resolve to a location in the same organization: the tenant
 * facade scopes that lookup, so a `locationId` naming another org's row fails
 * here even though Postgres foreign keys are exempt from RLS. Then the plan's
 * screen ceiling (`assertCanAddScreen`, its `PlanLimitError` returned as
 * `{ error }`, not thrown). The pairing code is unique while pending, so a rare
 * generation collision is retried once. Returns the code for the pair dialog.
 */
export async function createScreen(
  formData: FormData,
): Promise<{ error?: string; pairingCode?: string; screenId?: string }> {
  const ctx = await requireRole("screen.create");

  const raw: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && value.trim() !== "") raw[key] = value;
  }

  const parsed = screenSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the screen details." };
  }
  const { name, locationId } = parsed.data;

  const location = await ctx.db.location.findUnique({ where: { id: locationId } });
  if (!location) {
    return { error: "Choose a location from your organization." };
  }

  try {
    await assertCanAddScreen(ctx.organizationId);
  } catch (err) {
    if (err instanceof PlanLimitError) return { error: err.userMessage };
    throw err;
  }

  // The location is held, so that it cannot be removed as the screen is put in it.
  const add = () =>
    withOrgTransaction(ctx.organizationId, async (tx) => {
      if (!(await holdLocation(tx, locationId))) return null;
      return tx.screen.create({
        data: {
          organizationId: ctx.organizationId,
          name,
          locationId,
          status: "UNPAIRED",
          pairingCode: generatePairingCode(),
        },
      });
    });

  let created;
  try {
    created = await add();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    created = await add();
  }
  if (!created) return { error: "Choose a location from your organization." };

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.create",
    targetType: "Screen",
    targetId: created.id,
  });

  revalidatePath("/screens");
  return { pairingCode: created.pairingCode ?? undefined, screenId: created.id };
}

/**
 * Renames a screen and places it at a location. Its player stays paired. Gated by
 * `requireRole("screen.update")`; the location must be one of the caller's own.
 */
export async function updateScreen(
  pageOrganizationId: string,
  screenId: string,
  input: { name: string; locationId: string },
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.update");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const gone = { error: "That screen no longer exists." };
  if (typeof screenId !== "string") return gone;
  const parsed = screenSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the screen details." };
  }
  const { name, locationId } = parsed.data;

  const count = await withOrgTransaction(ctx.organizationId, async (tx) => {
    if (!(await holdLocation(tx, locationId))) return null;
    const moved = await tx.screen.updateMany({
      where: { id: screenId },
      data: { name, locationId },
    });
    return moved.count;
  });
  if (count === null) return { error: "Choose a location from your organization." };
  if (count === 0) return gone;

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.update",
    targetType: "Screen",
    targetId: screenId,
  });

  revalidatePath("/screens");
  revalidatePath("/locations");
  return {};
}

/**
 * Removes a screen: gone from every list, campaign and schedule, its player
 * disconnected and its place in the plan free. What it played stays in Analytics.
 * Gated by `requireRole("screen.delete")`. A screen with a LyneSign Pi on it
 * stays: the Pi is LyneSign's to move.
 */
export async function removeScreen(
  pageOrganizationId: string,
  screenId: string,
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.delete");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const gone = { error: "That screen no longer exists." };
  if (typeof screenId !== "string") return gone;

  const refused = await withOrgTransaction(ctx.organizationId, async (tx) => {
    // Held before the Pi is looked for, so that none can arrive meanwhile.
    if (!(await holdScreen(tx, screenId))) return gone;
    const screen = await tx.screen.findUniqueOrThrow({
      where: { id: screenId },
      select: { device: { select: { id: true } } },
    });
    if (screen.device) {
      return { error: "A LyneSign Pi is on this screen. Ask LyneSign to move it first." };
    }
    await tx.campaignScreen.deleteMany({ where: { screenId } });
    const rules = await tx.scheduleRuleScreen.findMany({
      where: { screenId },
      select: { scheduleRuleId: true },
    });
    await tx.scheduleRuleScreen.deleteMany({ where: { screenId } });
    await retireRulesWithoutTargets(tx, rules.map((rule) => rule.scheduleRuleId));
    await tx.screen.update({
      where: { id: screenId },
      data: {
        archivedAt: new Date(),
        status: "UNPAIRED",
        deviceTokenHash: null,
        pairingCode: null,
        playlistId: null,
        canvasId: null,
      },
    });
    return null;
  });
  if (refused) return refused;

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.delete",
    targetType: "Screen",
    targetId: screenId,
  });

  revalidatePath("/screens");
  revalidatePath("/locations");
  return {};
}

/**
 * Issues a fresh pairing code for an existing screen, unpairing it: the current
 * device token hash is cleared and the status returns to `UNPAIRED`, so the old
 * player can no longer authenticate. A screen a LyneSign Pi holds keeps both,
 * and the Pi plays on until another device pairs with the code. Gated by
 * `requireRole("screen.pair")`.
 */
export async function regeneratePairingCode(
  screenId: string,
): Promise<{ error?: string; pairingCode?: string }> {
  const ctx = await requireRole("screen.pair");

  const screen = await ctx.db.screen.findUnique({
    where: { id: screenId },
    select: { device: { select: { id: true } } },
  });
  const unpair = screen?.device ? {} : { status: "UNPAIRED" as const, deviceTokenHash: null };

  let updated;
  try {
    updated = await ctx.db.screen.update({
      where: { id: screenId },
      data: { pairingCode: generatePairingCode(), ...unpair },
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      updated = await ctx.db.screen.update({
        where: { id: screenId },
        data: { pairingCode: generatePairingCode(), ...unpair },
      });
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      return { error: "That screen is no longer available." };
    } else {
      throw err;
    }
  }

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.pair",
    targetType: "Screen",
    targetId: updated.id,
  });

  revalidatePath("/screens");
  return { pairingCode: updated.pairingCode ?? undefined };
}

/**
 * Points a screen at a playlist, a canvas, or nothing, through one call. Gated
 * by `requireRole("screen.update")`. The input is safe-parsed through
 * {@link setScreenContentSourceSchema}, whose refine already rejects a source
 * whose companion id is missing or forbidden. The `screenId`, and the
 * `playlistId` or `canvasId` it names, resolve through the tenant `ctx.db`
 * facade, so a foreign-org id simply misses and the call returns `{ error }`
 * without a write. The transaction sets both foreign keys every call, so
 * switching the source clears the pointer it no longer uses. A screen pointer is
 * not a structural canvas edit, so this never bumps a canvas revision.
 */
export async function setScreenContentSource(input: {
  screenId: string;
  source: "playlist" | "canvas" | "none";
  playlistId?: string;
  canvasId?: string;
}): Promise<{ ok: true } | { error: string }> {
  const ctx = await requireRole("screen.update");

  const parsed = setScreenContentSourceSchema.safeParse(input);
  if (!parsed.success) return { error: "That content source is not valid." };
  const { screenId, source, playlistId, canvasId } = parsed.data;

  const screen = await ctx.db.screen.findUnique({ where: { id: screenId } });
  if (!screen) return { error: "That screen no longer exists." };

  if (source === "playlist") {
    const playlist = await ctx.db.playlist.findFirst({
      where: { id: playlistId, archivedAt: null },
      select: { id: true },
    });
    if (!playlist) return { error: "That playlist is not available." };
  }

  if (source === "canvas") {
    const canvas = await ctx.db.canvas.findFirst({
      where: { id: canvasId, archivedAt: null },
      select: { id: true },
    });
    if (!canvas) return { error: "That canvas is not available." };
  }

  await withOrgTransaction(ctx.organizationId, async (tx) => {
    await tx.screen.update({
      where: { id: screenId },
      data: {
        playlistId: source === "playlist" ? (playlistId ?? null) : null,
        canvasId: source === "canvas" ? (canvasId ?? null) : null,
      },
    });
  });

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.setContentSource",
    targetType: "Screen",
    targetId: screenId,
  });

  revalidatePath("/screens");
  return { ok: true };
}

/** Writes one of a screen's switches for `ctx`, and records the change. */
async function switchScreen(
  ctx: Awaited<ReturnType<typeof requireRole>>,
  pageOrganizationId: string,
  screenId: string,
  enabled: boolean,
  field: "breaksEnabled" | "triviaEnabled" | "networkEnabled",
  action: string,
): Promise<{ error?: string }> {
  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const gone = { error: "That screen no longer exists." };
  // Prisma drops an `undefined` filter, so an unchecked id could match any screen.
  if (typeof screenId !== "string") return gone;
  if (typeof enabled !== "boolean") return { error: "Choose on or off." };

  const { count } = await ctx.db.screen.updateMany({
    where: { id: screenId },
    data: { [field]: enabled },
  });
  if (count === 0) return gone;

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action,
    targetType: "Screen",
    targetId: screenId,
    metadata: { enabled },
  });

  revalidatePath("/screens");
  return {};
}

/**
 * Switches the weather between one screen's content on or off. Gated by
 * `requireRole("screen.update")`. The arguments arrive through a server action,
 * so neither is trusted to have its declared type, and the tenant facade makes
 * another organization's screen id match nothing.
 */
export async function setScreenBreaks(
  pageOrganizationId: string,
  screenId: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.update");
  const field = "breaksEnabled";
  return switchScreen(ctx, pageOrganizationId, screenId, enabled, field, "screen.setBreaks");
}

/** Switches one screen's trivia and puzzles. Gated as {@link setScreenBreaks} is. */
export async function setScreenTrivia(
  pageOrganizationId: string,
  screenId: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.update");
  const field = "triviaEnabled";
  return switchScreen(ctx, pageOrganizationId, screenId, enabled, field, "screen.setTrivia");
}

/**
 * Switches one screen's network campaigns. They are LyneSign's own ads, so only
 * its team may, in an account they have opened.
 */
export async function setScreenNetwork(
  pageOrganizationId: string,
  screenId: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.update");
  if (!ctx.supportVisit || !platformCan(ctx.user.platformRole, "network.manage")) {
    return { error: "Only LyneSign's team can change that." };
  }
  const field = "networkEnabled";
  return switchScreen(ctx, pageOrganizationId, screenId, enabled, field, "screen.setNetwork");
}

/**
 * Gives a screen working hours of its own, or with an empty `field` those of its
 * location. Gated and checked as {@link setScreenBreaks} is.
 */
export async function setScreenHours(
  pageOrganizationId: string,
  screenId: string,
  field: string,
): Promise<{ error?: string }> {
  const ctx = await requireRole("screen.update");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const gone = { error: "That screen no longer exists." };
  if (typeof screenId !== "string") return gone;
  const hours = hoursColumn(field);
  if (hours === null) return { error: BAD_HOURS };
  if (Array.isArray(hours)) {
    const screen = await ctx.db.screen.findFirst({
      where: { id: screenId },
      select: { location: { select: { timeZone: true } } },
    });
    if (!screen) return gone;
    if (!realTimeZone(screen.location.timeZone)) return { error: NO_CLOCK };
  }

  const { count } = await ctx.db.screen.updateMany({
    where: { id: screenId },
    data: { hours },
  });
  if (count === 0) return gone;

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "screen.setHours",
    targetType: "Screen",
    targetId: screenId,
  });

  revalidatePath("/screens");
  return {};
}
