"use server";

import { revalidatePath } from "next/cache";
import { requireOrg, requireRole } from "@/lib/auth/context";
import { stalePage } from "@/lib/auth/stale-page";
import { assertCanAddLocation } from "@/lib/plan-limits";
import { PlanLimitError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { withOrgTransaction } from "@/lib/db/tenant";
import { BAD_HOURS, hoursColumn } from "@/lib/hours/column";
import { placeLocation } from "@/lib/places/location-address";
import { lookupZip } from "@/lib/places/zips";
import { retireRulesWithoutTargets, holdLocation } from "@/lib/removal";
import { locationSchema } from "@/lib/validation/locations";

/** The form's fields, blanks left out, checked. */
function parseLocation(formData: FormData) {
  const raw: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && value.trim() !== "") raw[key] = value;
  }
  return locationSchema.safeParse(raw);
}

/**
 * The working hours to save. A form that does not ask for them leaves them as
 * they are.
 */
function parseHoursField(formData: FormData) {
  const field = formData.get("hours");
  if (field === null) return { hours: undefined };
  const hours = hoursColumn(field);
  return hours === null ? { error: BAD_HOURS } : { hours };
}

/** The time zone a ZIP code sets, for the form to show, or null. */
export async function zipTimeZone(zip: string): Promise<string | null> {
  await requireOrg();
  return typeof zip === "string" ? (lookupZip(zip)?.timeZone ?? null) : null;
}

/**
 * Creates a location in the caller's active organization.
 *
 * Gated twice before the write: `requireRole("location.create")` for permission
 * and `assertCanAddLocation` for the plan's location ceiling (its
 * `PlanLimitError` is returned as `{ error }`, not thrown).
 */
export async function createLocation(
  pageOrganizationId: string,
  formData: FormData,
): Promise<{ error?: string }> {
  const ctx = await requireRole("location.create");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const parsed = parseLocation(formData);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check the location details.",
    };
  }
  const { name, locale, addressLine2 } = parsed.data;
  const hours = parseHoursField(formData);
  if ("error" in hours) return hours;

  try {
    await assertCanAddLocation(ctx.organizationId);
  } catch (err) {
    if (err instanceof PlanLimitError) return { error: err.userMessage };
    throw err;
  }

  const placed = await placeLocation(parsed.data, null);
  if ("error" in placed) return placed;

  const created = await ctx.db.location.create({
    data: {
      organizationId: ctx.organizationId,
      name,
      locale,
      addressLine2,
      ...hours,
      ...placed.data,
    },
  });

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "location.create",
    targetType: "Location",
    targetId: created.id,
  });

  revalidatePath("/locations");
  return {};
}

/**
 * Saves the location form over an existing location of the active organization.
 * A changed address is looked up again, so a wrong position is corrected by
 * changing it. Columns the form does not ask for are left alone, and so are
 * coordinates that came from elsewhere (an import) until the address changes.
 */
export async function updateLocation(
  pageOrganizationId: string,
  locationId: string,
  formData: FormData,
): Promise<{ error?: string }> {
  const ctx = await requireRole("location.update");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const parsed = parseLocation(formData);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check the location details.",
    };
  }
  const { name, locale } = parsed.data;
  const hours = parseHoursField(formData);
  if ("error" in hours) return hours;

  const current = await ctx.db.location.findUnique({ where: { id: locationId } });
  if (!current) return { error: "That location no longer exists." };

  const placed = await placeLocation(parsed.data, current);
  if ("error" in placed) return placed;

  await ctx.db.location.update({
    where: { id: locationId },
    data: { name, locale, ...hours, ...placed.data },
  });

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "location.update",
    targetType: "Location",
    targetId: locationId,
  });

  revalidatePath("/locations");
  return {};
}


/**
 * Removes a location that has no screens: gone from every list, map, campaign and
 * schedule. It stays in the database for the play history of screens removed
 * from it. Gated by `requireRole("location.delete")`.
 */
export async function removeLocation(
  pageOrganizationId: string,
  locationId: string,
): Promise<{ error?: string }> {
  const ctx = await requireRole("location.delete");

  const stale = stalePage(ctx, pageOrganizationId);
  if (stale) return stale;

  const gone = { error: "That location no longer exists." };
  if (typeof locationId !== "string") return gone;

  const refused = await withOrgTransaction(ctx.organizationId, async (tx) => {
    // Held before its screens are counted, so that none can arrive meanwhile.
    if (!(await holdLocation(tx, locationId))) return gone;
    const screens = await tx.screen.count({ where: { locationId } });
    if (screens > 0) {
      return { error: `Move or remove its ${screens} screen${screens === 1 ? "" : "s"} first.` };
    }
    await tx.campaignLocation.deleteMany({ where: { locationId } });
    const rules = await tx.scheduleRuleLocation.findMany({
      where: { locationId },
      select: { scheduleRuleId: true },
    });
    await tx.scheduleRuleLocation.deleteMany({ where: { locationId } });
    await retireRulesWithoutTargets(tx, rules.map((rule) => rule.scheduleRuleId));
    await tx.frameLocation.deleteMany({ where: { locationId } });
    await tx.location.update({ where: { id: locationId }, data: { archivedAt: new Date() } });
    return null;
  });
  if (refused) return refused;

  await writeAudit({
    organizationId: ctx.organizationId,
    actorType: "USER",
    actorId: ctx.user.id,
    action: "location.delete",
    targetType: "Location",
    targetId: locationId,
  });

  revalidatePath("/locations");
  return {};
}
