import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; pgPool?: Pool };

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");

  // The pool is ours on purpose, not just a side effect of using the driver
  // adapter. src/lib/db/tenant.ts runs every tenant query inside an interactive
  // transaction that first sets `app.current_org`, so connection checkout is on
  // the hot path and its limits are a tenancy concern, not a tuning detail.
  // Validated, not coerced: `Number("ten")` is NaN, and `pg` would quietly fall
  // back to its own default while the operator believed the override took.
  const poolMax = Number(process.env.DATABASE_POOL_MAX ?? 10);
  if (!Number.isInteger(poolMax) || poolMax < 1) {
    throw new Error(
      `DATABASE_POOL_MAX must be a positive integer (got ${JSON.stringify(process.env.DATABASE_POOL_MAX)})`,
    );
  }

  return new Pool({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    // Fail loudly rather than hanging forever when the pool is exhausted -- with
    // per-call transactions, exhaustion is the failure mode to watch for.
    connectionTimeoutMillis: 10_000,
    // `@prisma/adapter-pg` sends timestamps as UTC wall-clock text with no
    // offset, and reads them back by replacing the offset with +00:00. Both are
    // only true in a UTC session; on any other zone every instant is stored
    // shifted, invisibly to this client. Awaited before the connection is handed
    // out, and set here rather than in the URL so it overrides the server,
    // database, role and `options` defaults.
    onConnect: async (client) => {
      await client.query("SET TIME ZONE 'UTC'");
    },
  });
}

/**
 * The `pg` pool backing the Prisma client. Exported so a long-running process
 * (the worker) can drain it on shutdown; application code should not touch it.
 */
export const pgPool = globalForPrisma.pgPool ?? createPool();

/**
 * Unscoped Prisma client: neither the argument-rewriting guard of
 * `src/lib/db/tenant.ts` nor the RLS GUC applies to anything issued through it.
 *
 * It is NOT confined to one directory. It is confined to a fixed, enumerated set
 * of call sites, each of which either carries an explicit `organizationId` that
 * a validated `requireOrg()` / `requireRole()` produced, touches a global
 * (non-tenant) table, or is legitimately cross-organization. That list is
 * mechanically enforced: `eslint.config.mjs` forbids importing this module
 * everywhere and re-allows it file by file, so a NEW importer fails lint. Adding
 * a file to that allow-list is a deliberate act, not an accident.
 *
 * The sanctioned importers and why each one is safe:
 *
 *  - `src/lib/db/tenant.ts` -- builds the guarded facade on top of this client.
 *  - `src/lib/auth/config.ts`, `session.ts` -- the next-auth adapter and the
 *    credential-session writer work on global `User` / `Session` tables.
 *  - `src/lib/auth/context.ts` -- the bootstrap membership lookup that decides
 *    which organization a request is scoped to; it cannot itself be scoped.
 *    Also the existence check for a platform admin's support visit.
 *  - `src/lib/plan-limits/index.ts` -- counts and plan lookups with an explicit
 *    `organizationId` in every `where`, plus the global `Plan` table.
 *  - `src/lib/access/index.ts` -- reads one `Organization` and its
 *    `Subscription`, keyed on an explicit `organizationId`.
 *  - `src/lib/admin/organizations.ts` -- the platform admin's reads and writes
 *    across organizations; every export calls `requirePlatform()` first.
 *  - `src/lib/platform/team.ts` -- LyneSign's own team: global `User`, `Session`,
 *    `VerificationToken` and `PlatformInvitation` rows, platform audit entries, the
 *    end of a removed person's visits and the customer invitations they sent;
 *    every export calls `requirePlatform()` first.
 *  - `src/lib/platform/sponsors.ts` -- the global `Sponsor` and `BreakSettings`
 *    tables and their platform audit entries. `breakSettings()` and
 *    `activeSponsors()` are read for a screen and check nothing; every other
 *    export calls `requirePlatform()` first.
 *  - `src/lib/platform/trivia.ts` -- the global `TriviaQuestion` and
 *    `TriviaSettings` tables and their platform audit entries. What a screen is
 *    sent and what the worker collects check nothing; every other export calls
 *    `requirePlatform()` first.
 *  - `src/lib/platform/devices.ts` -- the global `Device` and `LicenseCode` tables
 *    and their platform audit entries, the team's names for those entries, a
 *    `Screen` or `Location` of any customer found by id to give to a Pi (a new
 *    screen carries the `organizationId` of its location), every customer's
 *    locations and screens to choose from, the version of the global `Release`
 *    sent to a Pi, and the screen a token names at enrolment. `enrolDevice()` and
 *    `deviceFromKey()` are a Pi's, let in by its license code or key; every other
 *    export calls `requirePlatform()` first.
 *  - `src/lib/platform/releases.ts` -- the global `Release` table, the release
 *    sent to each `Device`, and their platform audit entries; every export calls
 *    `requirePlatform()` first.
 *  - `src/lib/platform/map.ts` -- every customer's locations and screens, read
 *    only, for the Admin's Locations and Map pages; it calls `requirePlatform()`
 *    first.
 *  - `src/lib/platform/fleet-dashboard.ts` -- every Pi, its screen and its
 *    outages, read only, for the Admin dashboard; it calls `requirePlatform()`
 *    first.
 *  - `src/lib/platform/attention.ts` -- every Pi that is online, its screen,
 *    its plays of the last hour and the release last sent to it, read only, for
 *    the Admin dashboard; it calls `requirePlatform()` first.
 *  - `src/lib/platform/exports.ts` -- the Admin's CSV reports of Pis, outages
 *    and sponsor plays, read only; each calls `requirePlatform()` first.
 *  - `src/lib/network/plan.ts` -- the global `NetworkCampaign` table, read for a
 *    screen that is syncing.
 *  - `src/lib/platform/network.ts` -- the same table, for the Admin's Network
 *    campaigns page; every function calls `requirePlatform()` first.
 *  - `src/lib/player/screen-zone.ts` -- the global forecast table, for the time
 *    zone of a location.
 *  - `src/lib/places/backfill.ts` -- the list of organizations, for a one time
 *    update of their locations, which goes through `forOrg`.
 *  - `src/lib/platform/tvs.ts` -- the global `Tv` table and its platform audit
 *    entries; every export calls `requirePlatform()` first.
 *  - `src/lib/devices/checkin.ts` -- an enrolled Pi's own `Device` row, the
 *    `Screen` it is assigned, found by id, which it gets a new token for, and
 *    the global `Release` it was sent. The route lets the Pi in by its key
 *    before calling.
 *  - `src/lib/audit/index.ts` -- the unscoped fallback path for audit rows that
 *    have no organization (platform-level events).
 *  - `src/lib/email/index.ts` -- `OutboundEmail` is a global, non-tenant queue.
 *  - `src/lib/weather/cache.ts` -- `WeatherForecast` is a global table, one row
 *    per place; the `Location` it saves a match to goes through `forOrg`.
 *  - `src/lib/slug.ts` -- uniqueness check across all `Organization` rows.
 *  - `src/lib/player/device-auth.ts`, `src/app/api/player/**` -- device-token
 *    authentication: the caller is a screen, not a user, so there is no org
 *    context yet. The token hash is what establishes the org.
 *  - `src/app/api/health/route.ts` -- a liveness probe, no tenant data.
 *  - `src/app/(auth)/actions.ts` -- sign-up, sign-in, reset and invite accept:
 *    global `User` / `Session` / `Organization` / `PlatformInvitation` rows,
 *    before any org context exists.
 *  - `src/app/(app)/layout.tsx`, `(app)/settings/page.tsx`,
 *    `(app)/settings/actions.ts`, `(app)/billing/page.tsx` -- organization and
 *    membership reads for the org switcher and billing, each keyed on a
 *    validated `ctx.organizationId` or on the signed-in user's own id.
 *  - `src/app/(app)/users/actions.ts` -- the global `User` and `Organization`
 *    lookups only; its `Invitation` and `Membership` work goes through `ctx.db`.
 *  - `src/app/(app)/media/actions.ts` -- `MediaProcessingJob` is a global
 *    (non-tenant) queue table; every `MediaAsset` / `MediaFolder` access in the
 *    file goes through `ctx.db`.
 *  - `src/worker/jobs/**` -- background jobs are cross-organization by design.
 *  - `scripts/**`, `prisma/**` -- migration and seed tooling.
 *  - `**\/*.test.ts(x)`, `src/test/**` -- fixtures must be able to set up and
 *    assert across organizations, including the isolation suite that proves the
 *    guard works.
 *
 * Everything not on that list must go through `forOrg` / `withOrgTransaction`.
 *
 * NOTE for anything that may run on the edge runtime (middleware, edge routes):
 * `pg` is Node-only. Keep this module out of those bundles.
 */
export const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter: new PrismaPg(pgPool) });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.pgPool = pgPool;
}
