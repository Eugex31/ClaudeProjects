# Free Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The platform admin can give a chosen organization any paid plan at no cost, for example a non-profit.

**Architecture:** One nullable column on `Subscription`, `freeReason`: a value means the account is free and says why. It is set and cleared through the existing plan change, so access rules and plan limits need no change.

**Tech Stack:** Next.js 16 App Router, Prisma 6, PostgreSQL, Vitest, Playwright.

**Spec:** `docs/specs/2026-12-27-platform-admin-design.md`, section "Addition: free accounts".

## Global Constraints

- Starts only after the platform admin review fixes are committed, on branch `platform-admin`.
- Only super admins can make an account free or see the reason. The customer sees "free", never the reason.
- Free accounts are on Starter, Growth or Enterprise. A free account is `ACTIVE` with no trial end.
- The reason is required, trimmed, at most 200 characters.
- Suspension still applies to a free account. There is no expiry date and no partial discount.
- The migration only adds a column. It is applied to the test and development databases, with the dev server stopped by the controller.
- Vitest runs against the test database only. Never change Costa Signage Co in the development database.
- UI copy has no em dashes or emojis. No player changes.

## Review Focus

- Changing the size of a free account keeps it free.
- Making an account with an ended trial free unblocks it, and its screens get content again.
- Making a suspended account free leaves it suspended.
- Switching free off leaves the same plan, `ACTIVE`, not a trial.
- A reason of only spaces is refused and nothing is written.

---

### Task 1: Free accounts

**Files:**
- Modify: `prisma/schema.prisma`; create `prisma/migrations/20261227130000_free_accounts/migration.sql`
- Modify: `src/lib/admin/organizations.ts`, `src/app/admin/actions.ts`, `src/app/admin/facts.ts`
- Modify: `src/app/admin/organizations/[id]/page.tsx`, `src/app/admin/organizations/[id]/account-actions.tsx`, `src/app/(app)/billing/page.tsx`
- Modify: `docs/architecture.md`
- Test: `src/lib/admin/organizations.test.ts`, `src/app/admin/facts.test.ts`, `src/app/admin/organizations/[id]/account-actions.test.tsx`, `src/app/(app)/billing/page.test.tsx`, `src/test/e2e/platform-admin.spec.ts`

**Interfaces:**
- `Subscription.freeReason String?`
- `changePlan(organizationId: string, planKey: (typeof PAID_PLANS)[number], freeReason: string | null): Promise<{ error?: string }>`, and `changePlanAction` with the same parameters. `null` means a paying account.
- `AdminOrgRow` gains `planKey: PlanKey | null` and `freeReason: string | null`.
- `AccountActions` gains `planKey: "STARTER" | "GROWTH" | "ENTERPRISE" | null` (null for trial or no plan) and `freeReason: string | null`.

- [ ] **Step 1: Write the failing data tests** in `organizations.test.ts`:
  - `makes an account free with a trimmed reason`: `changePlan(id, "GROWTH", "  Registered non-profit  ")` leaves `planKey: "GROWTH"`, `status: "ACTIVE"`, `trialEndsAt: null`, `freeReason: "Registered non-profit"`.
  - `keeps a free account free when its plan changes`: then `changePlan(id, "STARTER", "Registered non-profit")` keeps the reason.
  - `switching free off keeps the plan`: `changePlan(id, "GROWTH", null)` gives `freeReason: null`, `status: "ACTIVE"`.
  - `refuses a blank or long reason`: `"   "` and a non-string give `{ error: "Say why this account is free." }`; 201 characters gives `{ error: "Keep the reason to 200 characters or fewer." }`; no row changes and no audit entry.
  - `unblocks an ended trial but not a suspension`: access becomes `"active"` for the first and stays `"suspended"` for the second.
  - The `platform.plan.change` metadata includes `free`, `freeReason` and `previouslyFree`.
- [ ] **Step 2: Write the failing UI tests:**
  - `facts.test.ts`: a free row has Plan `"Growth (free)"` and a `"Free because"` fact with the reason; a paying row has neither.
  - `account-actions.test.tsx`: with `planKey="GROWTH"` and `freeReason="Non-profit"` the checkbox "Free (100% discount)" is checked and the "Reason" input holds the text; unchecking and pressing "Save" calls `changePlanAction(id, "GROWTH", null)`; checking it and typing a reason sends the reason; "Save" is disabled with no plan, or with free checked and a blank reason.
  - `billing/page.test.tsx`: a free Growth account shows "Growth, free" and not the reason.
- [ ] **Step 3: Run them** with `DATABASE_URL` set to `lynesign_test`. Expected: FAIL.
- [ ] **Step 4: Implement**: migration, data module, action, facts, both pages, the form ("Save" replaces "Change plan"; the reason input shows only when free is checked).
- [ ] **Step 5: Extend the e2e journey:** the admin makes the customer free on Growth with a reason, and the customer's Billing page shows "Growth, free".
- [ ] **Step 6: Document** in the "Platform admin" section of `docs/architecture.md`: what `freeReason` means, and that future billing must never charge a subscription that has one.
- [ ] **Step 7: Verify:** full Vitest suite, `npm run typecheck`, `npm run lint`, `npm run test:e2e`. Expected: all pass.
- [ ] **Step 8: Commit** `feat(admin): free accounts for chosen organizations`
