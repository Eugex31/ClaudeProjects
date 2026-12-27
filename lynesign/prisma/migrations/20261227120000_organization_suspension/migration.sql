-- AlterTable
-- Set while the platform admin has suspended the organization.
ALTER TABLE "Organization" ADD COLUMN "suspendedAt" TIMESTAMPTZ(3);
