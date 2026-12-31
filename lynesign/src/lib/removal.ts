/**
 * What removing a screen or a location needs, and what anything that puts
 * something on one needs so as not to cross a removal.
 *
 * A held row cannot be removed until the transaction ends. A caller that also
 * locks Pi rows takes those first (see the lock order in `lib/devices/checkin.ts`).
 */

import type { Prisma } from "@prisma/client";

import type { TenantTransactionClient } from "@/lib/db/tenant";

/** Any transaction: an organization's own or the platform's. */
type Transaction = Pick<Prisma.TransactionClient, "$queryRaw">;

/** Holds the screen. False for one that is removed or not there. */
export async function holdScreen(tx: Transaction, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "Screen" WHERE "id" = ${id} AND "archivedAt" IS NULL FOR UPDATE`;
  return rows.length > 0;
}

/** Holds the location. False for one that is removed or not there. */
export async function holdLocation(tx: Transaction, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "Location" WHERE "id" = ${id} AND "archivedAt" IS NULL FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Deletes those of the rules that no longer play anywhere. The Schedule page
 * reaches a rule through its screens and locations, so one with neither could
 * not be seen or deleted, and would keep its playlist from being deleted.
 */
export async function deleteRulesWithoutTargets(
  tx: TenantTransactionClient,
  ruleIds: string[],
): Promise<void> {
  await tx.scheduleRule.deleteMany({
    where: { id: { in: ruleIds }, screens: { none: {} }, locations: { none: {} } },
  });
}
