-- The hash of the screen token each Pi was last given, so that unassigning,
-- moving or retiring a Pi ends that token and no other.

-- AlterTable
ALTER TABLE "Device" ADD COLUMN "screenTokenHash" TEXT;
