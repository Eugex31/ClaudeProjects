"use server";

import { revalidatePath } from "next/cache";

import { saveTv } from "@/lib/platform/tvs";

/** `saveTv` calls `requirePlatform` and validates the form itself. */
export async function saveTvAction(formData: FormData) {
  const result = await saveTv(formData);
  revalidatePath("/admin/tvs");
  // A device's page shows its TV.
  revalidatePath("/admin/devices", "layout");
  return result;
}
