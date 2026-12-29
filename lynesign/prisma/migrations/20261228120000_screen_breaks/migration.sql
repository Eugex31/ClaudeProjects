-- A customer can switch breaks off for a screen. They are on by default.

-- AlterTable
ALTER TABLE "Screen" ADD COLUMN "breaksEnabled" BOOLEAN NOT NULL DEFAULT true;
