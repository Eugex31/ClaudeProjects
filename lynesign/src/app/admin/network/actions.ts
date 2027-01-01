"use server";

import { revalidatePath } from "next/cache";

import {
  deleteCampaign,
  saveCampaign,
  setCampaignEnabled,
  startAdUpload,
} from "@/lib/platform/network";
import type { CampaignInput } from "@/lib/validation/network";

/**
 * Changes to the network campaigns. Each library function calls
 * `requirePlatform` and validates its own arguments.
 */
async function refreshed<T extends { error?: string }>(change: Promise<T>): Promise<T> {
  const result = await change;
  revalidatePath("/admin/network");
  return result;
}

export async function startAdUploadAction(sizeBytes: number, contentType: string) {
  return startAdUpload(sizeBytes, contentType);
}

export async function saveCampaignAction(input: CampaignInput) {
  return refreshed(saveCampaign(input));
}

export async function setCampaignEnabledAction(id: string, enabled: boolean) {
  return refreshed(setCampaignEnabled(id, enabled));
}

export async function deleteCampaignAction(id: string) {
  return refreshed(deleteCampaign(id));
}
