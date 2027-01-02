"use server";

import { revalidatePath } from "next/cache";

import {
  saveBreakSettings,
  saveSponsor,
  setSponsorEnabled,
  setWeatherBreaks,
  startSponsorUpload,
} from "@/lib/platform/sponsors";

/**
 * Changes to the sponsors and the break settings. Each library function calls
 * `requirePlatform` and validates its own arguments.
 */
async function refreshed<T extends { error?: string }>(change: Promise<T>): Promise<T> {
  const result = await change;
  revalidatePath("/admin/breaks");
  return result;
}

export async function startSponsorUploadAction(sizeBytes: number, contentType: string) {
  return startSponsorUpload(sizeBytes, contentType);
}

export async function saveSponsorAction(formData: FormData) {
  return refreshed(saveSponsor(formData));
}

export async function setSponsorEnabledAction(id: string, enabled: boolean) {
  return refreshed(setSponsorEnabled(id, enabled));
}

export async function saveBreakSettingsAction(everyMinutes: number, seconds: number) {
  return refreshed(saveBreakSettings(everyMinutes, seconds));
}

export async function setWeatherBreaksAction(on: boolean) {
  return refreshed(setWeatherBreaks(on));
}
