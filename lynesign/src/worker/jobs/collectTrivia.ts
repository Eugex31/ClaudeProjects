/**
 * Collects trivia questions once a day, and when the categories are no longer
 * those last collected. A collection that failed is tried again after an hour,
 * so a service that is down is not asked over and over.
 */

import {
  addTriviaQuestions,
  markTriviaAttempt,
  markTriviaCollected,
  triviaSettings,
} from "@/lib/platform/trivia";
import { collectFrom, type CollectOptions } from "@/lib/trivia/opentdb";

const HOUR_MS = 3_600_000;
const EVERY_MS = 24 * HOUR_MS;
const RETRY_MS = HOUR_MS;

export async function collectTrivia(
  now: Date = new Date(),
  options?: CollectOptions,
): Promise<void> {
  const { categories, collectedAt, attemptedAt, collectedCategories } = await triviaSettings();
  const within = (at: Date | null, ms: number) => at !== null && now.getTime() - at.getTime() < ms;
  const had = new Set(collectedCategories);
  const done = within(collectedAt, EVERY_MS) && categories.every((category) => had.has(category));
  if (categories.length === 0 || done || within(attemptedAt, RETRY_MS)) return;

  await markTriviaAttempt(now, categories);
  await collectFrom(categories, addTriviaQuestions, options);
  await markTriviaCollected(now, categories);
}
