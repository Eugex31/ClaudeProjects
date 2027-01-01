-- Trivia questions for the breaks, collected from Open Trivia DB, and what is
-- shown of them. Both are for the whole platform: they belong to no
-- organization, so they carry no row level security.

-- CreateTable
CREATE TABLE "TriviaQuestion" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "category" INTEGER NOT NULL,
    "answers" TEXT[],
    "correct" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TriviaQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TriviaSettings" (
    "id" TEXT NOT NULL,
    "categories" INTEGER[],
    "collectedAt" TIMESTAMPTZ(3),
    "attemptedAt" TIMESTAMPTZ(3),
    "collectedCategories" INTEGER[],

    CONSTRAINT "TriviaSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TriviaQuestion_question_key" ON "TriviaQuestion"("question");

-- CreateIndex
CREATE INDEX "TriviaQuestion_category_enabled_idx" ON "TriviaQuestion"("category", "enabled");
