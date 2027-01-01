-- How often each network campaign runs, and deleting one. A deleted campaign
-- keeps its row, so that its showings still carry its name.

-- AlterTable
ALTER TABLE "NetworkCampaign" ADD COLUMN "everyMinutes" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
