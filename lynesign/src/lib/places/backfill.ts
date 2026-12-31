/**
 * Places the US locations saved before the ZIP code set their time zone and
 * position, of every organization, as saving them again would.
 */

import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { lookupPlace } from "./index";
import { placeLocation } from "./location-address";
import { isUsState } from "./us-states";
import { lookupZip } from "./zips";

export async function backfillLocations(): Promise<{ updated: string[]; left: string[] }> {
  const updated: string[] = [];
  const left: string[] = [];
  for (const { id } of await prisma.organization.findMany({ select: { id: true } })) {
    const db = forOrg(id);
    for (const location of await db.location.findMany()) {
      const { countryCode, region } = location;
      // One with nothing filled in may be in the US: it is listed, not skipped.
      if (countryCode ? countryCode !== "US" : region && !isUsState(region)) continue;
      // The middle of a city or ZIP area is worth replacing; a finer position,
      // from a street or an import, is not.
      const rough = [
        lookupPlace(location.city ?? "", region ?? ""),
        lookupZip(location.postalCode ?? ""),
      ].some(
        (at) => at?.latitude === location.latitude && at?.longitude === location.longitude,
      );
      const keep = location.latitude !== null && !rough;
      const placed = await placeLocation(
        {
          name: location.name,
          locale: location.locale,
          addressLine1: location.addressLine1 ?? undefined,
          city: location.city ?? undefined,
          region: region ?? undefined,
          postalCode: location.postalCode ?? undefined,
          timeZone: location.timeZone,
        },
        // Without the old position it is worked out afresh.
        keep
          ? { ...location, matchedPlace: location.matchedPlace ?? location.city }
          : { ...location, latitude: null },
      );
      if ("error" in placed) {
        left.push(location.name);
        continue;
      }
      await db.location.update({ where: { id: location.id }, data: placed.data });
      updated.push(location.name);
    }
  }
  return { updated, left };
}
