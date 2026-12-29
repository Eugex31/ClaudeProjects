-- One row per break a screen showed with a sponsor's logo on it. Sponsors are
-- the platform's, so it belongs to no organization and carries no row level
-- security. "screenId" is no foreign key: a sponsor's count outlives the screen.

-- CreateTable
CREATE TABLE "SponsorPlay" (
    "id" TEXT NOT NULL,
    "sponsorId" TEXT NOT NULL,
    "screenId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "airedAt" TIMESTAMPTZ(3) NOT NULL,
    "durationSeconds" INTEGER NOT NULL,

    CONSTRAINT "SponsorPlay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SponsorPlay_day_sponsorId_idx" ON "SponsorPlay"("day", "sponsorId");

-- CreateIndex
CREATE INDEX "SponsorPlay_airedAt_idx" ON "SponsorPlay"("airedAt");

-- AddForeignKey
ALTER TABLE "SponsorPlay" ADD CONSTRAINT "SponsorPlay_sponsorId_fkey" FOREIGN KEY ("sponsorId") REFERENCES "Sponsor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
