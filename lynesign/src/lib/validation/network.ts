/** What the Network campaigns page accepts. Safe to import in the browser. */

import { z } from "zod";
import { US_STATES } from "@/lib/places/us-states";

export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
/** Each side. A screen decodes the whole picture, however small its file. */
export const MAX_PICTURE_PIXELS = 4096;

/** How often one campaign may be asked to run on a screen. */
export const CAMPAIGN_MINUTES = { min: 1, max: 240, default: 10 };
const MINUTES_REFUSED = "Show it every 1 to 240 minutes.";

export const PICTURE_TYPES = ["image/png", "image/jpeg"];
export const VIDEO_TYPE = "video/mp4";
export const AD_ACCEPT = [...PICTURE_TYPES, VIDEO_TYPE].join(",");

export const WRONG_TYPE = "The file must be a PNG or JPEG picture or an MP4 video.";
export const PICTURE_TOO_BIG = "A picture must be 10 MB or smaller.";
export const VIDEO_TOO_BIG = "A video must be 100 MB or smaller.";

/** Why a file of this size and declared type is not taken, or null when it may be. */
export function adFileError(sizeBytes: number, contentType: string): string | null {
  const video = contentType === VIDEO_TYPE;
  if (!video && !PICTURE_TYPES.includes(contentType)) return WRONG_TYPE;
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return "The file is empty.";
  if (video) return sizeBytes > MAX_VIDEO_BYTES ? VIDEO_TOO_BIG : null;
  return sizeBytes > MAX_PICTURE_BYTES ? PICTURE_TOO_BIG : null;
}

const UPLOAD_KEY = /^platform\/network-uploads\/[0-9a-f]{32}$/;

const state = z.enum(US_STATES.map((s) => s.code) as [string, ...string[]], {
  message: "Choose states from the list.",
});

const text = (message: string) =>
  z.string({ message }).trim().min(1, message).max(120, "Use 120 characters at most.");

/** The campaign form. `organizationIds` and `states` count only when asked for. */
export const campaignSchema = z
  .object({
    id: z.string().optional(),
    name: text("Enter the campaign's name."),
    advertiser: text("Enter the advertiser's name."),
    startsOn: z.iso.date({ message: "Choose the first day." }),
    endsOn: z.iso.date({ message: "Choose the last day." }),
    who: z.enum(["all", "chosen"], { message: "Choose which customers." }),
    organizationIds: z.array(z.string()),
    where: z.enum(["everywhere", "states"], { message: "Choose where the ad appears." }),
    states: z.array(state),
    everyMinutes: z
      .number({ message: MINUTES_REFUSED })
      .int(MINUTES_REFUSED)
      .min(CAMPAIGN_MINUTES.min, MINUTES_REFUSED)
      .max(CAMPAIGN_MINUTES.max, MINUTES_REFUSED),
    uploadKey: z.string().regex(UPLOAD_KEY, "The upload is not there. Try again.").optional(),
  })
  .refine((campaign) => campaign.endsOn >= campaign.startsOn, {
    message: "The last day cannot be before the first.",
  })
  .refine((campaign) => campaign.who === "all" || campaign.organizationIds.length > 0, {
    message: "Choose at least one customer.",
  })
  .refine((campaign) => campaign.where === "everywhere" || campaign.states.length > 0, {
    message: "Choose at least one state.",
  });

export type CampaignInput = z.input<typeof campaignSchema>;
