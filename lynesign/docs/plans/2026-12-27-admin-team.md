# Admin Team and Permissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The platform Owner invites teammates as Manager or Support, and each can do only what their role allows.

**Architecture:** `User.isSuperAdmin` becomes `User.platformRole`. Admin reads, writes and actions ask for a named platform permission. Inside an open customer account the admin role maps to a customer role, so the existing RBAC policy decides everything there.

**Tech Stack:** Next.js 16 App Router, Prisma 6 with `@prisma/adapter-pg`, PostgreSQL 18, Auth.js database sessions, Vitest 2, Playwright.

**Spec:** `docs/specs/2026-12-27-admin-team-design.md`

## Global Constraints

- Branch `admin-team`. Commit per task. Do not merge or push.
- Run every test with `DATABASE_URL="postgresql://lynesign_app:lynesign@localhost:5433/lynesign_test?schema=public"` set in the same command. The default `.env` is the development database and some suites truncate it.
- Apply each migration with `npx prisma migrate deploy` to the test database and then the development database. Stop the dev server first (Prisma generate on Windows).
- No em dashes and no emojis in code, comments or UI copy.
- The server refuses on every action whatever the page shows.
- A platform page or action refused: no session redirects to `/login`, anyone else gets `notFound()`.
- Invitation links expire after 7 days. Trial cap for Manager and Support: 30 days from today (UTC).
- Admin role to customer role inside a visit: OWNER to OWNER, MANAGER to ADMIN, SUPPORT to MANAGER.

## Review Focus

- Two Owners demoting or removing each other at once: one is refused and an Owner remains. (Task 3)
- A tab opened before the role was lowered: the action is refused by the server. (Task 2)
- An invited email typed with capitals or spaces: matched to the same person. (Task 3)
- A team invitation accepted after that email gained a customer account: refused, no role granted. (Task 3)
- A copied link opened in the Owner's signed-in browser: the new person is signed in and any open visit is cleared. (Task 4)

---

### Task 1: Platform roles replace the super admin flag

**Files:**
- Create: `prisma/migrations/20261227140000_platform_roles/migration.sql`, `src/lib/platform/permissions.ts`, `src/lib/platform/permissions.test.ts`
- Modify: `prisma/schema.prisma`, `prisma/seed.ts`, `src/lib/auth/{config,session,context,support}.ts`, `src/types/next-auth.d.ts`, `src/lib/rbac/can.ts`, `src/lib/audit/index.ts`, `src/app/(app)/layout.tsx`, `src/app/(app)/users/{actions.ts,page.tsx}`, `src/app/blocked/page.tsx`, every test that sets `isSuperAdmin`

**Interfaces:**
- Produces: `enum PlatformRole { OWNER MANAGER SUPPORT }`; `User.platformRole PlatformRole?`; `User.platformRemovedAt DateTime? @db.Timestamptz(3)`; `isSuperAdmin` is dropped, existing `true` rows become `OWNER` in the same migration.
- Produces: `session.user.platformRole: PlatformRole | null`, null when removed.
- Produces in `src/lib/platform/permissions.ts`:
  - `type PlatformPermission = "org.view" | "org.open" | "trial.extend" | "trial.extendFreely" | "plan.change" | "plan.free" | "org.suspend" | "team.manage"`
  - `platformCan(role: PlatformRole | null, permission: PlatformPermission): boolean`
  - `VISIT_ROLE: Record<PlatformRole, Role>`
  - `PLATFORM_ROLE_LABELS: Record<PlatformRole, string>` (Owner, Manager, Support)
- Produces: `Actor` of kind `user` is `{ kind: "user"; userId: string; role: Role | null }`. `can()` has no admin bypass.
- Produces: `requirePlatform(permission: PlatformPermission): Promise<SessionUser & { platformRole: PlatformRole }>` in `context.ts`, replacing `requireSuperAdmin`.

- [ ] **Step 1: Write the failing tests**

`permissions.test.ts` holds the whole table as data and asserts every cell:

```ts
const TABLE: Record<PlatformPermission, PlatformRole[]> = {
  "org.view": ["OWNER", "MANAGER", "SUPPORT"],
  "org.open": ["OWNER", "MANAGER", "SUPPORT"],
  "trial.extend": ["OWNER", "MANAGER", "SUPPORT"],
  "trial.extendFreely": ["OWNER"],
  "plan.change": ["OWNER", "MANAGER"],
  "plan.free": ["OWNER"],
  "org.suspend": ["OWNER", "MANAGER"],
  "team.manage": ["OWNER"],
};
```

Plus `platformCan(null, p) === false` for every `p`, and `VISIT_ROLE` equals `{ OWNER: "OWNER", MANAGER: "ADMIN", SUPPORT: "MANAGER" }`.

In `context.test.ts`:
- `a visit acts in the mapped customer role`: for each platform role, `requireOrg()` returns `role === VISIT_ROLE[r]`.
- `a support visit cannot manage users`: `requireRole("member.invite")` rejects for SUPPORT and resolves for MANAGER.
- `the admin role gives nothing without a visit`: a team member with a VIEWER membership is refused `screen.create`, and is sent to `/blocked` when that organization is suspended.
- `a removed person is not staff`: `platformRemovedAt` set gives `session.user.platformRole === null` in the session callback.

- [ ] **Step 2: Run them and see them fail** (`npx vitest run src/lib/platform src/lib/auth`)
- [ ] **Step 3: Make the change.** Let `npm run typecheck` list every `isSuperAdmin` use. `actorIsOwner` becomes `ctx.role === "OWNER"`. `supportActorIds` selects `"platformRole" IS NOT NULL` (present or removed). The seed creates or restores the Owner only when no user has `platformRole = OWNER` and `platformRemovedAt = null`.
- [ ] **Step 4: Full suite, typecheck, lint pass.** Existing tests that signed in a super admin now use `platformRole: "OWNER"`.
- [ ] **Step 5: Commit** `feat: platform roles replace the super admin flag`

---

### Task 2: Admin actions enforce the permission table

**Files:**
- Modify: `src/lib/admin/organizations.ts`, `src/app/admin/{actions.ts,layout.tsx}`, `src/app/admin/organizations/[id]/{page.tsx,account-actions.tsx}`, `src/components/app/support-banner.tsx`, `src/app/(app)/layout.tsx`
- Test: `src/lib/admin/organizations.test.ts`, `src/app/admin/organizations/[id]/account-actions.test.tsx`

**Interfaces:**
- Consumes: `requirePlatform`, `platformCan`, `PLATFORM_ROLE_LABELS`.
- Produces: `latestCappedTrialDate(now: Date): string` (`YYYY-MM-DD`, today UTC plus 30 days), exported from `organizations.ts`.
- Produces: `AccountActions` props `can: { changePlan: boolean; changeFree: boolean; suspend: boolean }` and `latestTrialDate: string | null` (null means no limit).
- Produces: `SupportBanner` prop `roleLabel: string`; text `You are in {name} as LyneSign {roleLabel}.`

Permission per function: list and get `org.view`; open, leave, visited `org.open`; `extendTrial` `trial.extend`; `changePlan` `plan.change`; suspend and reactivate `org.suspend`.

- [ ] **Step 1: Write the failing tests**
  - `each role may call only what its row allows`: every role against every export; refused calls reject with `NOT_FOUND` and write no audit entry.
  - `a manager cannot make an account free`: `changePlan(id, "GROWTH", "Charity")` returns `{ error: "Only an Owner can change a free account." }`.
  - `a manager cannot change or end a free account`: same error for a free organization with `freeReason` kept or null; the subscription is unchanged.
  - `support and manager can extend to the cap and no further`: `latestCappedTrialDate` succeeds; one day later returns `{ error: "Choose a date no later than <date> (UTC)." }`.
  - `the owner can extend past the cap`.
  - `a lowered role is refused at once`: sign in as MANAGER, lower to SUPPORT, `suspendOrganization` rejects.
  - Component: SUPPORT sees no Plan, Save, Suspend or Reactivate; MANAGER sees no Free checkbox, and on a free account sees no Plan or Save; the date input has `max={latestTrialDate}`.
- [ ] **Step 2: Run and see them fail**
- [ ] **Step 3: Implement.** The free check runs inside the `changePlan` transaction, against the stored row and the requested reason, so a change made in between cannot slip past.
- [ ] **Step 4: Tests, typecheck, lint pass**
- [ ] **Step 5: Commit** `feat: enforce admin permissions`

---

### Task 3: Team invitations, role changes and removal

**Files:**
- Create: `prisma/migrations/20261227150000_platform_invitations/migration.sql`, `src/lib/platform/team.ts`, `src/lib/platform/team.test.ts`
- Modify: `prisma/schema.prisma`, `src/lib/email/templates.ts`, `src/app/(auth)/actions.ts`, `src/app/(app)/users/actions.ts`, `src/lib/validation/members.ts`

**Interfaces:**
- Produces: model `PlatformInvitation { id, email, role PlatformRole, token @unique, expiresAt, acceptedAt?, invitedByUserId, createdAt }`, timestamps `@db.Timestamptz(3)`, not a tenant model.
- Produces in `team.ts`, each calling `requirePlatform("team.manage")` first:
  - `listTeam(): Promise<{ members: { userId: string; name: string | null; email: string; role: PlatformRole; joinedAt: Date }[]; invitations: { id: string; email: string; role: PlatformRole; url: string; expired: boolean }[] }>`
  - `inviteTeamMember(email: string, role: PlatformRole): Promise<{ error?: string }>`
  - `cancelInvitation(id: string): Promise<{ error?: string }>`
  - `changeTeamRole(userId: string, role: PlatformRole): Promise<{ error?: string }>`
  - `removeTeamMember(userId: string): Promise<{ error?: string }>`
- Produces: `acceptTeamInvite(token: string, formData: FormData): Promise<{ error?: string }>` in `(auth)/actions.ts`, public, redirects to `/admin`.
- Produces: `teamInvitationEmail(roleLabel: string, url: string): string`; link `${AUTH_URL}/team-invite/${token}`; mail goes through `queueMail`.

Messages: `"That person is already on the team."`, `"That email already has a customer account."`, `"The platform needs at least one Owner."`, `"You cannot remove yourself."`, `"That invitation is invalid or has expired."`, and for a customer invite to a team email `"That email cannot be invited."`.

- [ ] **Step 1: Write the failing tests**
  - `only an owner reaches any team function`.
  - `invite stores the email trimmed and lowercased, and queues the link`.
  - `inviting again replaces the token`; `a cancelled or expired link is refused`.
  - `an email with a customer account cannot be invited`; `nor accepted if the account appeared meanwhile`.
  - `accept creates the account with the role and signs in`; password under 12 characters refused.
  - `a removed person invited again is restored`: same `User.id`, new password, `platformRemovedAt` null.
  - `removal ends every session and reset link`: no `Session` or `pwreset:` token left, `hashedPassword` null; sign-in fails; `requestPasswordReset` sends nothing; `resetPassword` refuses.
  - `the last owner cannot be demoted or removed`; `nobody removes themselves`.
  - `two owners demoting each other at once leaves one` (run both with `Promise.all`).
  - `a team email cannot be invited to or accept a customer invitation`, present or removed.
  - `each change writes a platform entry` with `organizationId` null: `team.invite`, `team.invite.cancel`, `team.accept`, `team.role`, `team.remove`.
  - `a removed person still reads as LyneSign support`.
- [ ] **Step 2: Run and see them fail**
- [ ] **Step 3: Implement.** Role change and removal run in one transaction that first locks the active Owners (`SELECT ... FOR UPDATE`), then re-checks the caller is still one of them.
- [ ] **Step 4: Tests, typecheck, lint pass**
- [ ] **Step 5: Commit** `feat: admin team invitations, roles and removal`

---

### Task 4: Team pages and end to end

**Files:**
- Create: `src/app/admin/team/{page.tsx,team-table.tsx,actions.ts}`, `src/app/(auth)/team-invite/[token]/page.tsx`, `src/test/e2e/admin-team.spec.ts`
- Modify: `src/app/admin/layout.tsx`, `src/app/(auth)/forms.test.tsx`, `docs/architecture.md`, `README.md`

**Interfaces:**
- Consumes: everything Task 3 produces; `PLATFORM_ROLE_LABELS`.
- Produces: admin nav gains `{ href: "/admin/team", label: "Team" }` for `team.manage` only.

- [ ] **Step 1: Write the failing tests**
  - `forms.test.tsx`: add the team invite form, fields `name`, `password`, `method="post"`.
  - Page: a Manager or Support gets `notFound()` on `/admin/team`; the Owner sees members, open invitations with a Copy link button, and Invite.
  - `admin-team.spec.ts`: Owner invites Support; the link from the page is accepted in the same browser and lands on `/admin` signed in as the new person; that person opens a customer account, sees the banner with "Support", deletes nothing but adds web content, has no Users page action and no Suspend button; the Owner removes them and their next click lands on `/login`.
- [ ] **Step 2: Run and see them fail** (`npx vitest run "src/app/(auth)" src/app/admin`, then `npx playwright test admin-team`)
- [ ] **Step 3: Build the pages** with the existing `Table`, `Dialog`, `Select` and `PageHeader` components. Accepting clears the support cookie.
- [ ] **Step 4: Document** the roles and the table in `docs/architecture.md`; in `README.md` say the migration turns existing super admins into Owners.
- [ ] **Step 5: Everything passes:** `npx vitest run`, `npm run typecheck`, `npm run lint`, `npx playwright test`.
- [ ] **Step 6: Commit** `feat: admin team page and invitation link`
