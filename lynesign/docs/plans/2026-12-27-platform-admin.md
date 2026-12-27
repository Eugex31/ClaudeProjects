# Platform Admin Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the platform owner an `/admin` area to see and manage every organization, and make suspension and trial end take effect.

**Architecture:** One pure function decides an organization's access state. `requireOrg` and the player sync route enforce it. A guarded module under `src/lib/admin` does all cross-organization reads and writes, and "Open" lets a super admin's request resolve to a chosen organization so the existing pages are reused.

**Tech Stack:** Next.js 16.2.11 App Router, React 19, Prisma 6, PostgreSQL with row level security, Auth.js database sessions, Vitest 2, Playwright.

**Spec:** [docs/specs/2026-12-27-platform-admin-design.md](../specs/2026-12-27-platform-admin-design.md)

## Global Constraints

- Work on branch `platform-admin`. Commit per task. Do not merge or push unless the user asks.
- **Run Vitest only against the test database.** `vitest.config.ts` loads `.env`, which is the dev database, and the isolation suite truncates it. In the same shell, first set `DATABASE_URL` to `TEST_DATABASE_URL` from `scripts/ensure-test-db.mjs`, and confirm it ends in `/lynesign_test?schema=public` before running anything.
- **Never suspend or expire Costa Signage Co** while testing in the dev database. It drives a real screen, and blocking it clears that player's saved media. Use a throwaway organization.
- Only super admins reach admin pages, actions and data. Everyone else gets `notFound()`; a signed-out visitor is redirected to `/login`.
- Nothing is deleted by suspension or trial end.
- Files that import `@/lib/db/root` must be on the allow-list in `eslint.config.mjs` and named in the comment in `src/lib/db/root.ts`.
- No player changes.
- UI copy has no em dashes and no emojis.
- Admin pages use the existing `AppShell` and `src/components/ui`.
- Server components pass only serializable props to client components (no functions, no `bigint`; format with `formatBytes` on the server).

**Test harness used by every new server test:** mock `next/headers` with a `Map`-backed cookie jar (`get`, `set`, `delete`); mock `next/navigation` so `redirect(to)` throws `Error("REDIRECT:" + to)` and `notFound()` throws `Error("NOT_FOUND")`; mock `next/cache` `revalidatePath`; partially mock `@/lib/auth/session` so `getServerAuth` returns a user the test sets. Call `seedPlans()` in `beforeAll`.

## Review Focus

1. A trial end date that is past, today, or not a date: past and junk are refused with a message and change nothing; today runs to the end of the day. (Task 4)
2. An organization id that does not exist, from a stale page or a typed address, including a support cookie for a deleted organization: not found, or normal resolution, never a crash. (Tasks 4 and 6)
3. An account suspended while a member is mid-session: their next click or save goes to the notice page and changes nothing. (Task 2)
4. A blocked member who also belongs to a healthy organization: they can switch to it from the notice page. (Task 2)
5. An organization with no subscription row: shown as "No plan", never expires, and changing its plan creates the subscription. (Tasks 1 and 4)

---

### Task 1: Access state

**Files:**
- Modify: `prisma/schema.prisma` (`Organization.suspendedAt DateTime? @db.Timestamptz(3)`)
- Create: `prisma/migrations/20261227120000_organization_suspension/migration.sql`
- Create: `src/lib/access/state.ts`, `src/lib/access/index.ts`, `src/test/helpers/orgs.ts`
- Modify: `eslint.config.mjs`, `src/lib/db/root.ts` (allow `src/lib/access/index.ts`)
- Test: `src/lib/access/state.test.ts`

**Interfaces (produces):**
- `type AccessState = "active" | "suspended" | "trialEnded"`
- `accessState(org: { suspendedAt: Date | null }, subscription: { status: SubscriptionStatus; trialEndsAt: Date | null } | null, now: Date): AccessState`
- `getAccessState(organizationId: string, now?: Date): Promise<AccessState>`
- `makeOrg(options?: { suspendedAt?: Date; subscription?: { planKey: PlanKey; status: SubscriptionStatus; trialEndsAt?: Date } | null }): Promise<{ org: Organization; owner: User }>`. `subscription` defaults to none; `owner` has an ACTIVE `OWNER` membership.

- [ ] **Step 1: Write the failing test**

```ts
const now = new Date("2026-12-27T12:00:00Z");
const trial = (end: string | null) => ({ status: "TRIALING" as const, trialEndsAt: end ? new Date(end) : null });
const open = { suspendedAt: null };

expect(accessState(open, null, now)).toBe("active");
expect(accessState(open, trial("2026-12-28T00:00:00Z"), now)).toBe("active");
expect(accessState(open, trial("2026-12-27T12:00:00Z"), now)).toBe("trialEnded");
expect(accessState(open, trial(null), now)).toBe("active");
expect(accessState(open, { status: "ACTIVE", trialEndsAt: new Date("2020-01-01") }, now)).toBe("active");
expect(accessState({ suspendedAt: now }, trial("2020-01-01T00:00:00Z"), now)).toBe("suspended");
```

Plus one database test: `getAccessState` of a `makeOrg({ suspendedAt: new Date() })` is `"suspended"`, and of a `makeOrg()` is `"active"`.

- [ ] **Step 2: Run** `npx vitest run src/lib/access`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Migration is `ALTER TABLE "Organization" ADD COLUMN "suspendedAt" TIMESTAMPTZ(3);`. Stop the dev server (it locks the Prisma engine on Windows), then `npx prisma migrate deploy` for the dev database, again with `DATABASE_URL` set to the test database, then `npx prisma generate`.
- [ ] **Step 4: Run** `npx vitest run src/lib/access`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): organization access state`

### Task 2: Block the web app

**Files:**
- Modify: `src/lib/errors/index.ts`, `src/lib/auth/context.ts`, `src/app/(app)/layout.tsx`
- Modify: the five routes `src/app/api/{media/[id]/url,campaigns/[id]/preview,canvas/[id]/preview,playlists/[id]/preview,screens/[id]/preview}/route.ts` to call `requireApiRole`
- Create: `src/app/blocked/page.tsx`
- Modify: any test mock of `@/lib/auth/context` that exercises those routes (add `requireApiRole`)
- Test: `src/lib/auth/blocked.test.ts`

**Interfaces:**
- Consumes: `getAccessState`
- Produces: `class AccessBlockedError extends AppError` (`code = "access_blocked"`, `httpStatus = 403`)
- `requireOrg()` and `requireRole(action)`: same return shape; redirect to `/blocked` when blocked and the user is not a super admin
- `requireApiRole(action: Action)`: same as `requireRole` but throws `AccessBlockedError` instead of redirecting, so `toProblem` answers 403
- `listActiveOrgs(userId: string): Promise<{ id: string; name: string }[]>` in `context.ts`, used by the layout and `/blocked`

- [ ] **Step 1: Write the failing test**

```ts
// suspended org, signed in as its owner
await expect(requireOrg()).rejects.toThrow("REDIRECT:/blocked");
await expect(requireRole("screen.create")).rejects.toThrow("REDIRECT:/blocked");
await expect(requireApiRole("screen.view")).rejects.toMatchObject({ httpStatus: 403, code: "access_blocked" });

// an ended trial behaves the same
await expect(requireOrg()).rejects.toThrow("REDIRECT:/blocked");

// a super admin who is a member of the suspended org gets in
await expect(requireOrg()).resolves.toMatchObject({ organizationId: org.id });

// a real server action changes nothing
await expect(createLocation(formData)).rejects.toThrow("REDIRECT:/blocked");
expect(await prisma.location.count({ where: { organizationId: org.id } })).toBe(0);

// the media url route refuses
expect((await GET(request, params)).status).toBe(403);
```

Use the real signature of `createLocation` in `src/app/(app)/locations/actions.ts`.

- [ ] **Step 2: Run it.** Expected: FAIL, `requireApiRole` is not exported.
- [ ] **Step 3: Implement.** One internal loader in `context.ts` returns the context plus the access state; `requireOrg` and `requireApiRole` differ only in how they refuse.
- [ ] **Step 4: Write the notice page.** `src/app/blocked/page.tsx`, outside the `(app)` group so it cannot loop. Signed out: `/login`. No membership: `/`. Active, or super admin: `/dashboard`. It shows "This account is suspended." or "Your free trial has ended.", then "Contact LyneSign to continue. Your data is kept.", the `OrgSwitcher` when the user has more than one organization, and a sign out form using `signOutAction`.
- [ ] **Step 5: Test the page** in `src/app/blocked/page.test.tsx`: for a suspended owner who also belongs to an active organization it renders the suspended sentence, a sign out button and the organization switcher; for an active organization it redirects to `/dashboard`.
- [ ] **Step 6: Run** the whole suite. Expected: PASS.
- [ ] **Step 7: Commit** `feat(admin): block suspended and expired accounts in the app`

### Task 3: Block the screens

**Files:**
- Modify: `src/app/api/player/sync/route.ts`
- Test: `src/app/api/player/sync/access.test.ts` (a separate file from `sync.test.ts`, so it does not need MinIO)

**Interfaces:** Consumes `getAccessState`, `makeOrg`.

- [ ] **Step 1: Write the failing test.** A paired screen with an assigned playlist:

```ts
expect((await sync()).source).toBe("playlist");
await suspend(org);
expect(await sync()).toMatchObject({ source: "none", playlist: null, canvas: null, campaign: null, schedule: null, screenId: screen.id });
// reactivating restores it
expect((await sync()).source).toBe("playlist");
```

Repeat the blocked assertion for an ended trial, and assert that `POST /api/player/heartbeat` from the suspended organization's screen still answers 200.

- [ ] **Step 2: Run it.** Expected: FAIL, source is `"playlist"` while suspended.
- [ ] **Step 3: Implement** the check right after `authenticateDevice`, returning the same body shape the route already uses for `"none"`.
- [ ] **Step 4: Run** `npx vitest run src/app/api/player`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): blocked accounts stop showing content`

### Task 4: Guarded admin data

**Files:**
- Modify: `src/lib/auth/context.ts`, `src/lib/dashboard.ts` (export the online rule as `isScreenOnline(screen, nowMs)`)
- Create: `src/lib/admin/organizations.ts`
- Modify: `eslint.config.mjs`, `src/lib/db/root.ts` (allow it)
- Test: `src/lib/admin/organizations.test.ts`

**Interfaces (produces):**
- `requireSuperAdmin(): Promise<{ id: string; email: string; isSuperAdmin: boolean }>`
- `PAID_PLANS = ["STARTER", "GROWTH", "ENTERPRISE"] as const`
- `listOrganizations(now?: Date): Promise<AdminOrgRow[]>`, newest first
- `getOrganization(id: string, now?: Date): Promise<AdminOrgDetail>`, `notFound()` for an unknown id
- `AdminOrgRow = { id: string; name: string; createdAt: Date; planName: string | null; access: AccessState; trialEndsAt: Date | null; screensOnline: number; screensTotal: number; users: number; storageUsedBytes: bigint; storageLimitBytes: bigint | null }`
- `AdminOrgDetail = AdminOrgRow & { onTrial: boolean; members: { email: string; name: string | null; role: Role; status: MembershipStatus }[] }` (`onTrial` is subscription status `TRIALING`)
- `changePlan(id, planKey)`, `extendTrial(id, endDate: string)`, `suspendOrganization(id)`, `reactivateOrganization(id)`, each `Promise<{ error?: string }>`

Every exported function calls `requireSuperAdmin()` first. Storage and users count as in `src/lib/plan-limits` (users are ACTIVE memberships; storage is non-archived READY or UPLOADING; no subscription means trial limits).

- [ ] **Step 1: Write the failing tests**

```ts
// guard: for a signed-in normal user every export refuses and writes nothing
await expect(listOrganizations()).rejects.toThrow("NOT_FOUND");
await expect(suspendOrganization(org.id)).rejects.toThrow("NOT_FOUND");
// ...same for getOrganization, changePlan, extendTrial, reactivateOrganization
// signed out
await expect(listOrganizations()).rejects.toThrow("REDIRECT:/login");

// list: one org with 2 screens (1 seen now, 1 a day ago), 1 owner, 100 bytes of READY media
expect(row).toMatchObject({ screensOnline: 1, screensTotal: 2, users: 1, storageUsedBytes: BigInt(100), planName: null, access: "active" });

// change plan creates the subscription when there is none
await changePlan(org.id, "STARTER");
expect(sub).toMatchObject({ planKey: "STARTER", status: "ACTIVE", trialEndsAt: null });
expect(await changePlan(org.id, "TRIAL" as never)).toHaveProperty("error");

// extend trial
await extendTrial(org.id, today);
expect(sub.trialEndsAt!.toISOString()).toBe(`${today}T23:59:59.999Z`);
for (const bad of [yesterday, "soon", "", "2027-02-31"]) expect(await extendTrial(org.id, bad)).toHaveProperty("error");
expect(await extendTrial(paidOrg.id, nextMonth)).toHaveProperty("error");

// suspend, reactivate, and the record
await suspendOrganization(org.id);
expect(await getAccessState(org.id)).toBe("suspended");
await reactivateOrganization(org.id);
expect(await getAccessState(org.id)).toBe("active");
expect(actions).toEqual(expect.arrayContaining(["platform.plan.change", "platform.trial.extend", "platform.org.suspend", "platform.org.reactivate"]));

await expect(getOrganization("nope")).rejects.toThrow("NOT_FOUND");
await expect(suspendOrganization("nope")).rejects.toThrow("NOT_FOUND");
```

- [ ] **Step 2: Run** `npx vitest run src/lib/admin`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Audit entries carry the organization id, the admin's id, and `targetType: "Organization"`. `2027-02-31` must be refused, so compare the parsed date back to the input string.
- [ ] **Step 4: Run it, then `npm run lint`.** Expected: PASS, no new errors.
- [ ] **Step 5: Commit** `feat(admin): guarded organization data and account changes`

### Task 5: Admin pages

**Files:**
- Create: `src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `src/app/admin/organizations/[id]/page.tsx`, `src/app/admin/organizations/[id]/account-actions.tsx`, `src/app/admin/actions.ts`
- Modify: `src/components/app/app-shell.tsx` (`activeOrgId?: string`; without it the header reads "Platform admin" in place of the organization switcher)
- Test: `src/app/admin/organizations/[id]/account-actions.test.tsx`, `src/components/app/app-shell.test.tsx`

**Interfaces:**
- Consumes: Task 4
- Produces: `changePlanAction(id, planKey)`, `extendTrialAction(id, endDate)`, `suspendAction(id)`, `reactivateAction(id)`: call the library function, `revalidatePath("/admin", "layout")`, return its result
- `<AccountActions organizationId name access onTrial screensTotal />`

- [ ] **Step 1: Write the failing tests** (actions module mocked)

```ts
// trial org
expect(screen.getByLabelText("Trial ends on")).toBeDefined();
// paid org
expect(screen.queryByLabelText("Trial ends on")).toBeNull();
// suspend asks first
fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
expect(suspendAction).not.toHaveBeenCalled();
expect(screen.getByText("3 screens will stop showing content.")).toBeDefined();
fireEvent.click(screen.getByRole("button", { name: "Suspend account" }));
expect(suspendAction).toHaveBeenCalledWith("o1");
// suspended org offers Reactivate, not Suspend
// an { error } result is shown in an element with role="alert"
```

And in the app shell test: without `activeOrgId` it shows "Platform admin".

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Layout: `requireSuperAdmin()`, then `AppShell` with one nav item `{ href: "/admin", label: "Organizations", icon: "dashboard" }` and `orgs={[]}`. List columns in the order of `AdminOrgRow`, plan "No plan" when null, each name linking to the organization page. Detail page shows the same facts, members, and `AccountActions`. Use `components/ui/table` directly, `select` for the plan, `input type="date"` for the trial, `dialog` for the confirmation.
- [ ] **Step 4: Run** the tests, `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): organization list and account pages`

### Task 6: Open a customer's account

**Files:**
- Modify: `src/lib/auth/context.ts`, `src/app/admin/actions.ts`, `src/app/admin/organizations/[id]/page.tsx` (Open button)
- Modify: `src/app/(app)/layout.tsx`, `src/app/(app)/layout.test.tsx`, `src/components/app/app-shell.tsx` (`banner?: React.ReactNode` above the header)
- Modify: `src/app/(app)/settings/actions.ts` (`switchOrg`), `src/app/(auth)/actions.ts` (`signOutAction`)
- Create: `src/components/app/support-banner.tsx`
- Test: `src/lib/auth/support.test.ts`, `src/app/(app)/layout.test.tsx`

**Interfaces (produces):**
- `SUPPORT_ORG_COOKIE = "lynesign_support_org"` exported from `context.ts`
- `requireOrg()` additionally returns `supportVisit: boolean`
- `openOrganizationAction(id: string)`, `leaveOrganizationAction()`
- `<SupportBanner organizationName={string} />`: "You are in {name} as LyneSign support." and a Leave button

- [ ] **Step 1: Write the failing tests**

```ts
// open: cookie set, entry written, lands on the dashboard
await expect(openOrganizationAction(org.id)).rejects.toThrow("REDIRECT:/dashboard");
expect(await requireOrg()).toMatchObject({ organizationId: org.id, role: "OWNER", supportVisit: true });
expect(await prisma.membership.count({ where: { userId: admin.id } })).toBe(0);
// a blocked organization can still be opened
// leave: cookie gone, entry written
await expect(leaveOrganizationAction()).rejects.toThrow(`REDIRECT:/admin/organizations/${org.id}`);
// a normal user with a hand-set support cookie stays in their own organization
expect(await requireOrg()).toMatchObject({ organizationId: mine.id, supportVisit: false });
await expect(openOrganizationAction(other.id)).rejects.toThrow("NOT_FOUND");
// a cookie naming a deleted org falls back: an admin with no membership gets NotFoundError
// switchOrg and signOutAction both delete the support cookie
```

Layout test: on `NotFoundError`, a super admin is redirected to `/admin`, anyone else to `/register?onboard=1`; during a visit it renders the banner with the organization's name.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The cookie is a session cookie (`httpOnly`, `sameSite: "lax"`, `secure` in production, `path: "/"`). `requireOrg` honours it only when `user.isSuperAdmin` (database sessions read that from the database on every request) and the organization exists; the role is `OWNER`. Audit actions are `support.open` and `support.leave`. During a visit the layout adds the visited organization to the switcher's list so its name shows.
- [ ] **Step 4: Run** the whole suite, including `src/test/isolation`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): open a customer account as support`

### Task 7: "LyneSign support" in recent activity

**Files:**
- Modify: `src/lib/audit/index.ts`, `src/lib/dashboard.ts`, `src/components/app/recent-activity.tsx`
- Test: `src/lib/dashboard.support.test.ts`, `src/components/app/recent-activity.test.tsx`

**Interfaces:**
- `supportActorIds(organizationId: string, actorIds: string[]): Promise<Set<string>>`: super admins among them who are not members of that organization
- `RecentActivityItem` gains `bySupport: boolean`

- [ ] **Step 1: Write the failing tests:** an entry by a non-member super admin has `bySupport: true` and renders "by LyneSign support"; entries by a member, including a super admin member, and by a screen do not.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): label support actions for customers`

### Task 8: Prove it end to end

**Files:**
- Create: `src/test/e2e/platform-admin.spec.ts`
- Modify: `docs/architecture.md` (a short "Platform admin" section: access states, where they are enforced, the support cookie)
- Modify: `docs/specs/2026-12-27-platform-admin-design.md` (status: built)

- [ ] **Step 1: Write the spec.** Register a customer, give them a screen with a device token and a playlist, create a super admin in the test database with `hashPassword` and a password generated in the spec. Then, in the browser and with `request` for sync:
  1. the customer visiting `/admin` gets 404;
  2. the admin signs in and lands on `/admin`, and sees the organization;
  3. Suspend and confirm: sync returns `source: "none"`, and the customer's next page is `/blocked`;
  4. Reactivate: sync returns `source: "playlist"`;
  5. Open: the banner names the organization and `/screens` lists its screen; Leave returns to the organization page;
  6. the customer's dashboard shows "by LyneSign support".
- [ ] **Step 2: Run** `npm run test:e2e`. Expected: all specs pass.
- [ ] **Step 3: Run** the full Vitest suite, `npm run typecheck`, `npm run lint`. Expected: all pass, no new lint errors.
- [ ] **Step 4: Check by eye** in the dev app: `/admin` and one organization page, with a throwaway organization for suspend and reactivate.
- [ ] **Step 5: Commit** `test(admin): platform admin journey`
