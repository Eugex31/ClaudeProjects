-- AlterTable
-- Why the platform admin made the account free. Null for a paying account.
ALTER TABLE "Subscription" ADD COLUMN "freeReason" TEXT;
