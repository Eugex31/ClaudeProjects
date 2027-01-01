/** Fixtures for trivia: questions already collected, so that nothing asks the service. */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";

/** A General Knowledge question, on, unless told otherwise. */
export function question(over: Partial<Prisma.TriviaQuestionCreateInput> = {}) {
  return prisma.triviaQuestion.create({
    data: {
      question: `Which is the first? ${randomUUID()}`,
      category: 9,
      answers: ["One", "Two", "Three", "Four"],
      correct: 0,
      ...over,
    },
  });
}

/** Forgets the platform-wide rows trivia reads. */
export async function clearTrivia() {
  await prisma.triviaQuestion.deleteMany();
  await prisma.triviaSettings.deleteMany();
}
