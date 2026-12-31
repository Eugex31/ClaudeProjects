"use server";

import { revalidatePath } from "next/cache";

import { offerRelease, publishRelease, startReleaseUpload } from "@/lib/platform/releases";

/** Each library function calls `requirePlatform` and validates its own arguments. */
export async function startReleaseUploadAction(sizeBytes: number) {
  return startReleaseUpload(sizeBytes);
}

export async function publishReleaseAction(key: string) {
  const result = await publishRelease(key);
  revalidatePath("/admin/releases");
  // A device's page offers the releases.
  revalidatePath("/admin/devices", "layout");
  return result;
}

export async function offerReleaseAction(releaseId: string, to: string[] | "all", installNow: boolean) {
  const result = await offerRelease(releaseId, to, installNow);
  revalidatePath("/admin/devices", "layout");
  return result;
}
