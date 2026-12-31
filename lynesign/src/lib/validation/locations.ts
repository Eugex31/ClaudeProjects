import { z } from "zod";

import { realTimeZone } from "@/lib/devices/timing";

/**
 * Fields of the location form, each checked on its own. What the address needs
 * depends on where it is: see `placeLocation`. `parentId` is accepted as a free
 * string here; the action verifies it names a location in the caller's own
 * organization before the write (referential-integrity checks are exempt from
 * row-level security). `region` is a US state code, or `OUTSIDE_US`. `timeZone`
 * is only chosen where the ZIP code cannot set it.
 */
export const locationSchema = z.object({
  name: z.string().trim().min(1, "Enter a location name."),
  parentId: z.string().trim().min(1).optional(),
  // Schedules and the Pi both need a zone that exists. UTC is "not set yet".
  timeZone: z
    .string()
    .trim()
    .min(1)
    .refine(
      (zone) => zone === "UTC" || realTimeZone(zone) !== null,
      "Enter a real time zone, such as America/Chicago.",
    )
    .optional(),
  locale: z.string().trim().min(1).default("en-US"),
  addressLine1: z.string().trim().min(1).optional(),
  addressLine2: z.string().trim().min(1).optional(),
  city: z.string().trim().min(1).optional(),
  region: z.string().trim().min(1).optional(),
  postalCode: z.string().trim().min(1).optional(),
  countryCode: z.string().trim().min(1).optional(),
});

export type LocationInput = z.infer<typeof locationSchema>;
