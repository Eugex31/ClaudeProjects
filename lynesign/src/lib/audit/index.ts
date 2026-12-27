import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { withOrgTransaction } from "@/lib/db/tenant";

/**
 * One audit-log entry to record. `organizationId` is what decides the write
 * path: set it for a tenant action (member creates a location) and the row goes
 * through `withOrgTransaction`, so the tenant guard and Postgres RLS both apply;
 * omit it for a platform-level action (system boot, a cross-org job) and the row
 * is written unscoped with a null owner.
 */
export interface AuditInput {
  organizationId?: string;
  actorType: "USER" | "SCREEN" | "SYSTEM";
  actorId?: string;
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

export async function writeAudit(input: AuditInput): Promise<void> {
  // Fields common to both paths. On the scoped path Layer 1 injects
  // `organizationId` inside the transaction, so it is deliberately absent here;
  // adding it would only have to match the bound org anyway.
  const entry = {
    actorType: input.actorType,
    actorId: input.actorId ?? null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
  };

  if (input.organizationId) {
    await withOrgTransaction(input.organizationId, (tx) => tx.auditLog.create({ data: entry }));
    return;
  }

  await prisma.auditLog.create({ data: { ...entry, organizationId: null } });
}

/**
 * The actors an organization knows only as LyneSign support: people with a
 * platform role, present or removed, and no membership in it. `User` is global,
 * while `Membership` is read under this organization's RLS context, so a
 * membership elsewhere does not count.
 */
export async function supportActorIds(
  organizationId: string,
  actorIds: string[],
): Promise<Set<string>> {
  if (actorIds.length === 0) return new Set();
  const rows = await withOrgTransaction(
    organizationId,
    (tx) => tx.$queryRaw<{ id: string }[]>`
      SELECT u."id" FROM "User" u
      WHERE u."id" IN (${Prisma.join(actorIds)})
        AND u."platformRole" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "Membership" m
          WHERE m."userId" = u."id" AND m."organizationId" = ${organizationId}
        )
    `,
  );
  return new Set(rows.map((row) => row.id));
}
