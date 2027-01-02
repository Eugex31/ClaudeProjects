"use server";

import { revalidatePath } from "next/cache";

import {
  saveTriviaCategories,
  setSpotDifference,
  setTriviaQuestionEnabled,
} from "@/lib/platform/trivia";

/**
 * Changes to what trivia is shown. Each library function calls `requirePlatform`
 * and validates its own arguments.
 */
async function refreshed<T>(change: Promise<T>): Promise<T> {
  const result = await change;
  revalidatePath("/admin/trivia");
  return result;
}

export async function setTriviaQuestionEnabledAction(id: string, enabled: boolean) {
  return refreshed(setTriviaQuestionEnabled(id, enabled));
}

export async function saveTriviaCategoriesAction(categories: number[]) {
  return refreshed(saveTriviaCategories(categories));
}

export async function setSpotDifferenceAction(on: boolean) {
  return refreshed(setSpotDifference(on));
}
