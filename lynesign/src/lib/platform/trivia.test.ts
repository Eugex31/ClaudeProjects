/** What LyneSign's team may see and change of the trivia. */

import type { PlatformRole } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import {
  listTrivia,
  saveTriviaCategories,
  setSpotDifference,
  setTriviaQuestionEnabled,
  triviaOverview,
} from "@/lib/platform/trivia";
import { clearTrivia, question } from "@/test/helpers/trivia";

let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "admin-1", email: "admin@x.test", platformRole } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

beforeEach(async () => {
  platformRole = "OWNER";
  await clearTrivia();
});
afterEach(clearTrivia);

const audited = (action: string) => prisma.auditLog.findMany({ where: { action } });

describe("who may", () => {
  it.each(["SUPPORT", null] as const)("see or change nothing: %s", async (role) => {
    const asked = await question();
    platformRole = role;

    for (const attempt of [
      () => triviaOverview(),
      () => listTrivia("", 1),
      () => setTriviaQuestionEnabled(asked.id, false),
      () => saveTriviaCategories([9]),
      () => setSpotDifference(false),
    ]) {
      await expect(attempt()).rejects.toThrow("NOT_FOUND");
    }
    expect((await prisma.triviaQuestion.findFirst())!.enabled).toBe(true);
    expect(await prisma.triviaSettings.count()).toBe(0);
  });
});

describe("listTrivia", () => {
  it("finds questions by their words, 50 to a page", async () => {
    await prisma.triviaQuestion.createMany({
      data: Array.from({ length: 51 }, (_, i) => ({
        question: `Planet ${String(i).padStart(2, "0")}?`,
        category: 9,
        answers: ["a", "b", "c", "d"],
        correct: 0,
      })),
    });
    await question({ question: "Which river?" });

    expect(await listTrivia(" planet ", 2)).toMatchObject({
      total: 51,
      page: 2,
      pages: 2,
      rows: [{ question: "Planet 50?" }],
    });
    expect(await listTrivia("", 99)).toMatchObject({ total: 52, page: 2 });
    expect(await listTrivia("", Number.NaN)).toMatchObject({ page: 1 });
  });
});

describe("triviaOverview", () => {
  it("counts the questions screens can be asked", async () => {
    await question();
    await question({ enabled: false });
    await question({ category: 24 });

    expect(await triviaOverview()).toMatchObject({ onHand: 1, collectedAt: null });
  });
});

describe("setSpotDifference", () => {
  it("has puzzles on until they are switched off", async () => {
    expect((await triviaOverview()).spotDifference).toBe(true);

    expect(await setSpotDifference(false)).toEqual({});

    expect((await triviaOverview()).spotDifference).toBe(false);
    expect(await audited("trivia.spot.off")).toMatchObject([{ actorId: "admin-1" }]);
  });

  it("leaves the ticked categories as they were", async () => {
    await setSpotDifference(false);
    // Nothing was saved before, so the ones ticked are the first ones.
    expect((await triviaOverview()).categories).toEqual([9, 17, 22, 27, 23, 21]);

    await saveTriviaCategories([24]);
    await setSpotDifference(true);

    expect(await triviaOverview()).toMatchObject({ categories: [24], spotDifference: true });
    expect(await audited("trivia.spot.on")).toHaveLength(1);
  });

  it("refuses what is not yes or no", async () => {
    expect(await setSpotDifference("off" as unknown as boolean)).toHaveProperty("error");
    expect(await prisma.triviaSettings.count()).toBe(0);
  });
});

describe("setTriviaQuestionEnabled", () => {
  it("switches a question, and records who did", async () => {
    const asked = await question();

    expect(await setTriviaQuestionEnabled(asked.id, false)).toEqual({});

    expect((await prisma.triviaQuestion.findFirst())!.enabled).toBe(false);
    expect(await audited("trivia.question.off")).toMatchObject([{ targetId: asked.id }]);
  });

  it("refuses a question that is not there", async () => {
    expect((await setTriviaQuestionEnabled("nothing", false)).error).toBeDefined();
    expect((await setTriviaQuestionEnabled({} as never, false)).error).toBeDefined();
  });
});

describe("saveTriviaCategories", () => {
  const collected = new Date("2027-01-01T12:00:00Z");
  const held = () =>
    prisma.triviaSettings.create({
      data: {
        id: "platform",
        categories: [9],
        collectedCategories: [9],
        collectedAt: collected,
        attemptedAt: collected,
      },
    });

  it("keeps the choice, and lets it be collected for at once", async () => {
    await held();

    expect(await saveTriviaCategories([24, 9, 24])).toEqual({});

    expect(await prisma.triviaSettings.findFirst()).toMatchObject({
      categories: [9, 24],
      collectedCategories: [9],
      // Still the day the questions on hand came.
      collectedAt: collected,
      attemptedAt: null,
    });
  });

  it("changes nothing about collecting when the choice is the same", async () => {
    await held();

    await saveTriviaCategories([9]);

    expect((await prisma.triviaSettings.findFirst())!.attemptedAt).toEqual(collected);
  });

  it("takes none at all, and refuses what is not on the list", async () => {
    expect(await saveTriviaCategories([])).toEqual({});
    expect((await saveTriviaCategories([9, 99])).error).toBeDefined();
    expect((await saveTriviaCategories("9" as never)).error).toBeDefined();
    expect((await prisma.triviaSettings.findFirst())!.categories).toEqual([]);
  });
});
