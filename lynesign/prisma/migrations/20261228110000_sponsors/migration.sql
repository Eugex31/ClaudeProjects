-- Sponsors of the breaks and how often breaks happen. Both are for the whole
-- platform: they belong to no organization, so they carry no row level security.

-- CreateTable
CREATE TABLE "Sponsor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "logoId" TEXT NOT NULL,
    "logoKey" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE NOT NULL,
    "states" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Sponsor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BreakSettings" (
    "id" TEXT NOT NULL,
    "everyMinutes" INTEGER NOT NULL DEFAULT 3,
    "seconds" INTEGER NOT NULL DEFAULT 15,

    CONSTRAINT "BreakSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Sponsor_logoId_key" ON "Sponsor"("logoId");
