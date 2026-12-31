-- Sending a release is a one-time order to the version a Pi ran then, so that a
-- Pi changed by hand since is not put back.

-- AlterTable
ALTER TABLE "Device" ADD COLUMN "releaseFromVersion" TEXT;
