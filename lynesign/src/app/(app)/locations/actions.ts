"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/context";
import { stalePage } from "@/lib/auth/stale-page";
import { assertCanAddLocation } from "@/lib/plan-limits";
import { PlanLimitError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { lookupPlace } from "@/lib/places";
import { US_STATES } from "@/lib/places/us-states";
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
 * Where an address is on the map. A state makes it a US location; a city there
 * that is not found, or no city, leaves it with no coordinates.
 */
function placeFields(city: string | undefined, region: string | undefined) {
  const code = region?.toUpperCase();
  const isState = US_STATES.some((state) => state.code === code);
  const match = isState && city ? lookupPlace(city, code!) : null;
  return {
    city: city ?? null,
    region: (isState ? code : region) ?? null,
    countryCode: isState ? "US" : null,
    latitude: match?.latitude ?? null,
    longitude: match?.longitude ?? null,
    matchedPlace: match?.label ?? null,
  };
}

/**
 * Creates a location in the caller's active organization.
 *
 * Gated twice before the write: `requireRole("location.create")` for permission
 * and `assertCanAddLocation` for the plan's location ceiling (its
 * `PlanLimitError` is returned as `{ error }`, not thrown). When `parentId` is
 * supplied it must resolve to a location in the same organization; the tenant
 * facade scopes that lookup, so a `parentId` pointing at another org's row
 * fails this check even though Postgres foreign keys are exempt from RLS.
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
  const { name, parentId, timeZone, locale, city, region, ...address } = parsed.data;

  if (parentId) {
    const parent = await ctx.db.location.findUnique({ where: { id: parentId } });
    if (!parent) {
      return { error: "Choose a parent location from your organization." };
    }
  }

  try {
    await assertCanAddLocation(ctx.organizationId);
  } catch (err) {
    if (err instanceof PlanLimitError) return { error: err.userMessage };
    throw err;
  }

  const created = await ctx.db.location.create({
    data: {
      organizationId: ctx.organizationId,
      name,
      parentId,
      timeZone,
      locale,
      ...address,
      ...placeFields(city, region),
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
 * The city and state are looked up again, so a wrong match is corrected by
 * changing them. Columns the form does not ask for are left alone, and so are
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
  const { name, parentId, timeZone, locale, city, region } = parsed.data;

  const locations = await ctx.db.location.findMany();
  const byId = new Map(locations.map((location) => [location.id, location]));
  const current = byId.get(locationId);
  if (!current) return { error: "That location no longer exists." };

  if (parentId) {
    if (!byId.has(parentId)) {
      return { error: "Choose a parent location from your organization." };
    }
    // Walk up from the new parent: meeting this location would make a loop.
    const seen = new Set<string>();
    let cursor: string | null = parentId;
    while (cursor !== null && !seen.has(cursor)) {
      if (cursor === locationId) return { error: "A location cannot be inside itself." };
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
  }

  const place = placeFields(city, region);
  const moved = place.city !== current.city || place.region !== current.region;

  await ctx.db.location.update({
    where: { id: locationId },
    data: {
      name,
      parentId: parentId ?? null,
      timeZone,
      locale,
      ...(moved || place.matchedPlace ? place : {}),
    },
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
