-- The place a location's coordinates were looked up for, shown so that a wrong
-- match can be corrected.

-- AlterTable
ALTER TABLE "Location" ADD COLUMN "matchedPlace" TEXT;
