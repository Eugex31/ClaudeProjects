/**
 * The trivia questions and what is shown of them, for the whole platform.
 * `triviaSettings`, `triviaForDay` and the collector's three writes are for a
 * screen and the worker, and check nothing. Every other export calls
 * `requirePlatform` before it touches the database. Their arguments arrive
 * through server actions, so none is trusted to have its declared type.
 */

import { Prisma } from "@prisma/client";
import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { DEFAULT_TRIVIA_CATEGORIES, TRIVIA_CATEGORIES } from "@/lib/trivia/categories";
import type { Collected } from "@/lib/trivia/opentdb";
import type { TriviaQuestionSent } from "@/lib/trivia/types";

const SETTINGS_ID = "platform";
/** The most a screen is sent. */
const PER_SCREEN = 100;
const PAGE_SIZE = 50;

const NOT_FOUND = "That question no longer exists.";

export type TriviaSettings = {
  categories: number[];
  collectedAt: Date | null;
  attemptedAt: Date | null;
  /** The categories as they were when last collected. */
  collectedCategories: number[];
  /** Whether screens show spot-the-difference puzzles. */
  spotDifference: boolean;
};

export async function triviaSettings(): Promise<TriviaSettings> {
  const row = await prisma.triviaSettings.findUnique({ where: { id: SETTINGS_ID } });
  return {
    categories: row?.categories ?? [...DEFAULT_TRIVIA_CATEGORIES],
    collectedAt: row?.collectedAt ?? null,
    attemptedAt: row?.attemptedAt ?? null,
    collectedCategories: row?.collectedCategories ?? [],
    spotDifference: row?.spotDifference ?? true,
  };
}

/**
 * The questions for the day `day` (yyyy-mm-dd): those on, of the ticked
 * categories, in an order that is another one each day.
 */
export async function triviaForDay(day: string): Promise<TriviaQuestionSent[]> {
  const { categories } = await triviaSettings();
  if (categories.length === 0) return [];
  return prisma.$queryRaw<TriviaQuestionSent[]>(Prisma.sql`
    SELECT "id", "question", "answers", "correct"
    FROM "TriviaQuestion"
    WHERE "enabled" AND "category" IN (${Prisma.join(categories)})
    ORDER BY md5("id" || ${day})
    LIMIT ${PER_SCREEN}
  `);
}

/** Keeps the questions not held yet. One already held stays as it is. */
export async function addTriviaQuestions(questions: Collected[]): Promise<void> {
  await prisma.triviaQuestion.createMany({ data: questions, skipDuplicates: true });
}

export async function markTriviaAttempt(at: Date, categories: number[]): Promise<void> {
  await prisma.triviaSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, categories, attemptedAt: at },
    update: { attemptedAt: at },
  });
}

export async function markTriviaCollected(at: Date, categories: number[]): Promise<void> {
  await prisma.triviaSettings.update({
    where: { id: SETTINGS_ID },
    data: { collectedAt: at, collectedCategories: categories },
  });
}

/** What is on and on hand. */
export async function triviaOverview(): Promise<{
  categories: number[];
  collectedAt: Date | null;
  onHand: number;
  spotDifference: boolean;
}> {
  await requirePlatform("breaks.manage");
  const { categories, collectedAt, spotDifference } = await triviaSettings();
  const onHand = await prisma.triviaQuestion.count({
    where: { enabled: true, category: { in: categories } },
  });
  return { categories, collectedAt, onHand, spotDifference };
}

export type TriviaRow = {
  id: string;
  question: string;
  category: number;
  answers: string[];
  correct: number;
  enabled: boolean;
};

/** A page of every question held, of those with `q` in them when it is given. */
export async function listTrivia(
  q: string,
  page: number,
): Promise<{ rows: TriviaRow[]; total: number; page: number; pages: number }> {
  await requirePlatform("breaks.manage");
  const where: Prisma.TriviaQuestionWhereInput =
    typeof q === "string" && q.trim() !== ""
      ? { question: { contains: q.trim().slice(0, 140), mode: "insensitive" } }
      : {};
  const total = await prisma.triviaQuestion.count({ where });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const at = Number.isInteger(page) ? Math.min(Math.max(page, 1), pages) : 1;
  const rows = await prisma.triviaQuestion.findMany({
    where,
    orderBy: [{ question: "asc" }],
    skip: (at - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      question: true,
      category: true,
      answers: true,
      correct: true,
      enabled: true,
    },
  });
  return { rows, total, page: at, pages };
}

export async function setTriviaQuestionEnabled(
  id: string,
  enabled: boolean,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (typeof id !== "string" || typeof enabled !== "boolean") return { error: NOT_FOUND };
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.triviaQuestion.updateMany({ where: { id }, data: { enabled } });
    if (count === 0) return { error: NOT_FOUND };
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId: caller.id,
        action: enabled ? "trivia.question.on" : "trivia.question.off",
        targetType: "TriviaQuestion",
        targetId: id,
        metadata: {},
      },
    });
    return {};
  });
}

/** Which categories screens are asked from. The worker collects for a change at once. */
export async function saveTriviaCategories(ids: number[]): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (!Array.isArray(ids) || !ids.every((id) => TRIVIA_CATEGORIES.some((c) => c.id === id))) {
    return { error: "Choose from the list." };
  }
  const categories = [...new Set(ids)].sort((a, b) => a - b);
  const held = (await triviaSettings()).categories;
  const changed = String(categories) !== String([...held].sort((a, b) => a - b));
  await prisma.$transaction(async (tx) => {
    await tx.triviaSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, categories },
      // A change is collected for without waiting for an earlier attempt's hour.
      update: { categories, ...(changed && { attemptedAt: null }) },
    });
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId: caller.id,
        action: "trivia.categories.updated",
        targetType: "TriviaSettings",
        targetId: SETTINGS_ID,
        metadata: { categories },
      },
    });
  });
  return {};
}

/** Whether screens show spot-the-difference puzzles between their content. */
export async function setSpotDifference(on: boolean): Promise<{ error?: string }> {
  const caller = await requirePlatform("breaks.manage");
  if (typeof on !== "boolean") return { error: "Choose on or off." };
  const { categories } = await triviaSettings();
  await prisma.$transaction(async (tx) => {
    await tx.triviaSettings.upsert({
      where: { id: SETTINGS_ID },
      // A row made here keeps the categories ticked until now.
      create: { id: SETTINGS_ID, categories, spotDifference: on },
      update: { spotDifference: on },
    });
    await tx.auditLog.create({
      data: {
        organizationId: null,
        actorType: "USER",
        actorId: caller.id,
        action: on ? "trivia.spot.on" : "trivia.spot.off",
        targetType: "TriviaSettings",
        targetId: SETTINGS_ID,
        metadata: {},
      },
    });
  });
  return {};
}
