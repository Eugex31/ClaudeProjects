-- "Install now" holds for a while after a release is sent, so that a Pi offline
-- for days does not restart in the middle of the day.

-- AlterTable
ALTER TABLE "Device" ADD COLUMN "releaseOrderedAt" TIMESTAMPTZ(3);
