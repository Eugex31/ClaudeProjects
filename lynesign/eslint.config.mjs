import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Files allowed to import the unscoped Prisma client (`src/lib/db/root.ts`).
 *
 * This list is the enforcement half of the invariant documented at the top of
 * `src/lib/db/root.ts`: the unscoped client is confined to an enumerated set of
 * call sites, each of which either carries an explicit `organizationId` from a
 * validated `requireOrg()` / `requireRole()`, touches a global (non-tenant)
 * table, or is legitimately cross-organization. Everything else must go through
 * `forOrg` / `withOrgTransaction`, which apply the tenant guard and the RLS GUC.
 *
 * Adding an entry here is a deliberate decision that needs the same reasoning.
 * Keep it in sync with the doc comment in `src/lib/db/root.ts`.
 */
const RAW_PRISMA_ALLOWED = [
  // Builds the guarded facade on top of the unscoped client.
  "src/lib/db/tenant.ts",
  // Global User / Session tables, and the bootstrap membership lookup that
  // decides which organization a request is scoped to.
  "src/lib/auth/config.ts",
  "src/lib/auth/session.ts",
  "src/lib/auth/context.ts",
  // Explicit `organizationId` in every where, plus the global Plan table.
  "src/lib/plan-limits/index.ts",
  // Organization and its Subscription, keyed on an explicit `organizationId`.
  "src/lib/access/index.ts",
  // Cross-organization by design; every export requires a platform role.
  "src/lib/admin/organizations.ts",
  // Global User, Session and PlatformInvitation rows; every export requires an Owner.
  "src/lib/platform/team.ts",
  // Global Sponsor and BreakSettings tables and platform audit entries; a change
  // or a list requires `breaks.manage`, the two reads a screen needs do not.
  "src/lib/platform/sponsors.ts",
  // Global trivia tables and platform audit entries; a change or a list requires
  // `breaks.manage`, what a screen and the collector need does not.
  "src/lib/platform/trivia.ts",
  // Global Device and LicenseCode tables, platform audit entries, and a
  // customer's screen or location found by id; a change requires
  // `devices.manage`, and a Pi is let in by its license code or its key.
  "src/lib/platform/devices.ts",
  // The global Release and Device tables and platform audit entries; publishing
  // or sending requires `releases.publish`, a list `devices.view`.
  "src/lib/platform/releases.ts",
  // The global Tv table and its platform audit entries; a change requires
  // `devices.manage`, a list `devices.view`.
  "src/lib/platform/tvs.ts",
  // The Admin map: every customer's locations, read only, after requirePlatform.
  "src/lib/platform/map.ts",
  // The Admin dashboard: every Pi and its outages, read only, after requirePlatform.
  "src/lib/platform/fleet-dashboard.ts",
  // Its list of what is wrong with each Pi, read only, after `requirePlatform()`.
  "src/lib/platform/attention.ts",
  // The team's CSV reports: every Pi, outage and sponsor play, read only, after
  // `requirePlatform()`.
  "src/lib/platform/exports.ts",
  // The network campaigns for a screen being synced: a global table, read only.
  "src/lib/network/plan.ts",
  // The same campaigns, changed only after `requirePlatform()`.
  "src/lib/platform/network.ts",
  // A location's forecast zone, from the global forecast table.
  "src/lib/player/screen-zone.ts",
  // Places the locations of every organization once; each row is read and
  // written through forOrg, only the list of organizations is unscoped.
  "src/lib/places/backfill.ts",
  // An enrolled Pi's check-in: its global Device row, the screen it is assigned
  // and the global Release it was sent, found by id. The route has matched the
  // Pi's key.
  "src/lib/devices/checkin.ts",
  // Unscoped fallback for platform-level audit rows with no organization.
  "src/lib/audit/index.ts",
  // OutboundEmail is a global, non-tenant queue.
  "src/lib/email/index.ts",
  // WeatherForecast is a global, non-tenant cache table.
  "src/lib/weather/cache.ts",
  // Slug uniqueness across all Organization rows.
  "src/lib/slug.ts",
  // Device-token auth: the caller is a screen, so no org context exists yet.
  "src/lib/player/device-auth.ts",
  "src/app/api/player/**",
  // Liveness probe, no tenant data.
  "src/app/api/health/route.ts",
  // Sign-up / sign-in / reset / invite accept: global rows, pre-org-context.
  "src/app/(auth)/actions.ts",
  // Organization and membership reads keyed on a validated ctx.organizationId
  // or on the signed-in user's own id.
  "src/app/(app)/layout.tsx",
  "src/app/(app)/settings/page.tsx",
  "src/app/(app)/settings/actions.ts",
  "src/app/(app)/billing/page.tsx",
  // Global User / Organization lookups only; Invitation and Membership work
  // goes through ctx.db.
  "src/app/(app)/users/actions.ts",
  // MediaProcessingJob is a global (non-tenant) queue table.
  "src/app/(app)/media/actions.ts",
  // Background jobs are cross-organization by design.
  "src/worker/jobs/**",
  // Migration and seed tooling.
  "scripts/**",
  "prisma/**",
  // Fixtures and the isolation suite must be able to reach across orgs.
  "src/test/**",
  "**/*.test.ts",
  "**/*.test.tsx",
];

/** Every spelling of the unscoped client's module path. */
const RAW_PRISMA_PATTERNS = ["@/lib/db/root", "**/lib/db/root", "./root", "../root", "../db/root"];

const RAW_PRISMA_MESSAGE =
  "Import forOrg/withOrgTransaction from @/lib/db/tenant instead. The unscoped client bypasses " +
  "both the tenant guard and RLS. If this call site genuinely needs it, add the file to " +
  "RAW_PRISMA_ALLOWED in eslint.config.mjs and to the doc comment in src/lib/db/root.ts.";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Claude Code's throwaway git worktrees carry their own full copy of the
    // tree; never lint into them.
    ".claude/**",
    // The built Raspberry Pi player.
    "player/dist/**",
  ]),
  {
    name: "lynesign/raw-prisma-confinement",
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [{ group: RAW_PRISMA_PATTERNS, message: RAW_PRISMA_MESSAGE }],
        },
      ],
    },
  },
  {
    name: "lynesign/raw-prisma-confinement-allowed",
    files: RAW_PRISMA_ALLOWED,
    rules: { "no-restricted-imports": "off" },
  },
]);

export default eslintConfig;
