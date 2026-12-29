/** What the Breaks page accepts. Safe to import in the browser. */

import { z } from "zod";
import { US_STATES } from "@/lib/places/us-states";

export const MAX_LOGO_BYTES = 500 * 1024;
export const LOGO_TOO_BIG = "The logo must be 500 KB or smaller.";
/** Each side. A screen decodes the whole picture, however small its file. */
export const MAX_LOGO_PIXELS = 4000;

export const EVERY_MINUTES = { min: 1, max: 60 };
export const BREAK_SECONDS = { min: 5, max: 60 };

function whole({ min, max }: { min: number; max: number }, message: string) {
  return z.number({ message }).int(message).min(min, message).max(max, message);
}

export const breakSettingsSchema = z.object({
  everyMinutes: whole(EVERY_MINUTES, "Breaks can be every 1 to 60 minutes."),
  seconds: whole(BREAK_SECONDS, "A break can last 5 to 60 seconds."),
});

const state = z.enum(US_STATES.map((s) => s.code) as [string, ...string[]], {
  message: "Choose states from the list.",
});

/** The sponsor form, without the logo. `states` counts only when `where` says so. */
export const sponsorSchema = z
  .object({
    name: z
      .string({ message: "Enter the sponsor's name." })
      .trim()
      .min(1, "Enter the sponsor's name."),
    startsOn: z.iso.date({ message: "Choose the first day." }),
    endsOn: z.iso.date({ message: "Choose the last day." }),
    where: z.enum(["everywhere", "states"], { message: "Choose where the sponsor appears." }),
    states: z.array(state),
  })
  .refine((sponsor) => sponsor.endsOn >= sponsor.startsOn, {
    message: "The last day cannot be before the first.",
  })
  .refine((sponsor) => sponsor.where === "everywhere" || sponsor.states.length > 0, {
    message: "Choose at least one state.",
  });
