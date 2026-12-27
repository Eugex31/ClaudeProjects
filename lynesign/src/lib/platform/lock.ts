/**
 * The lock every change to LyneSign's team takes, accepting an invitation
 * included, so that they happen one at a time.
 */

import type { Prisma } from "@prisma/client";

/** Locks the active Owners until `tx` ends, and answers who they are. */
export function lockActiveOwners(tx: Prisma.TransactionClient): Promise<{ id: string }[]> {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User"
    WHERE "platformRole" = 'OWNER' AND "platformRemovedAt" IS NULL
    ORDER BY "id"
    FOR UPDATE
  `;
}
