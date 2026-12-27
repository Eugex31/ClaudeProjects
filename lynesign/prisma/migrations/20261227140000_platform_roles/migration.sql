-- The super admin flag becomes a platform role, so the two can never disagree.

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('OWNER', 'MANAGER', 'SUPPORT');

-- AlterTable
ALTER TABLE "User"
  ADD COLUMN "platformRole" "PlatformRole",
  -- When a team member was removed. Their record stays.
  ADD COLUMN "platformRemovedAt" TIMESTAMPTZ(3);

-- Existing super admins become Owners.
UPDATE "User" SET "platformRole" = 'OWNER' WHERE "isSuperAdmin";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "isSuperAdmin";
