/** What the Breaks page accepts. Safe to import in the browser. */

import { z } from "zod";
import { US_STATES } from "@/lib/places/us-states";

export const MAX_BANNER_BYTES = 20 * 1024 * 1024;
/** Each side. A screen decodes the whole picture, however small its file. */
export const MAX_BANNER_PIXELS = 4000;
/** The space the banner has on a 1920 x 1080 screen. */
export const BANNER_SIZE = "1620 x 300";

const BANNER_TYPES = ["video/mp4", "image/gif", "image/png", "image/jpeg"];
export const BANNER_ACCEPT = BANNER_TYPES.join(",");

export const WRONG_BANNER = "The banner must be an MP4 video or a GIF, PNG or JPEG picture.";
export const BANNER_TOO_BIG = "The banner must be 20 MB or smaller.";

/** Why a file of this size and declared type is not taken, or null when it may be. */
export function bannerFileError(sizeBytes: number, contentType: string): string | null {
  if (!BANNER_TYPES.includes(contentType)) return WRONG_BANNER;
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return "The file is empty.";
  return sizeBytes > MAX_BANNER_BYTES ? BANNER_TOO_BIG : null;
}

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

/** Where `startSponsorUpload` has the browser put a banner. */
export const BANNER_UPLOAD_KEY = /^platform\/sponsor-uploads\/[0-9a-f]{32}$/;

/** The sponsor form, without the banner. `states` counts only when `where` says so. */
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
