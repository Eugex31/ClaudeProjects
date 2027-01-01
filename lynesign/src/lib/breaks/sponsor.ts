/** A sponsor as a screen is sent it, with a link to its banner. */

import { DOWNLOAD_URL_TTL_SECONDS } from "@/lib/player/manifest";
import { storage } from "@/lib/storage";
import type { BreakSponsor } from "./types";

export async function asBreakSponsor({
  id,
  name,
  logoId,
  logoKey,
}: {
  id: string;
  name: string;
  logoId: string;
  logoKey: string;
}): Promise<BreakSponsor> {
  return {
    id,
    name,
    video: logoKey.endsWith(".mp4"),
    logo: {
      mediaId: logoId,
      url: await storage.createDownloadUrl(logoKey, DOWNLOAD_URL_TTL_SECONDS),
    },
  };
}
