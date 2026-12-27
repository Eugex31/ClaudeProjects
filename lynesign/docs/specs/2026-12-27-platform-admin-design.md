# LyneSign: platform admin area

Date: 2026-12-27
Status: built 2026-12-27

## Why

LyneSign has many organizations but nothing for the person who runs the platform.
Today a customer's plan can only be changed in the database, a trial never ends,
an account cannot be suspended, and helping a customer means having no way into
their account. The platform owner needs one place to see every organization and
manage it.

## Goals

- See every organization with its plan, trial end, screens online, users,
  storage and status.
- Change an organization's plan, extend its trial, suspend it and reactivate it.
- Open a customer's account and work in it with the pages that already exist.
- Make a trial end and a suspension actually take effect, in the web app and on
  the screens.
- Record what the platform admin does, where the customer can see it.

## Not in this version

- Taking payments (Stripe) or sending invoices.
- Notifications or emails about trials, suspension or plan changes.
- Creating or deleting organizations from the admin area.
- Editing plan limits or prices.
- Granting or removing the super admin flag from the app. It stays a seed or
  database operation.

## Would count as failure

- Anyone who is not a super admin reaching any admin page, action or data.
- A customer's data changing hands between organizations.
- A suspension or an expired trial deleting anything.
- The admin being able to change a customer's account with no record of it.

## How accounts work

The platform owner runs accounts by hand.

1. A customer signs up and gets a 14 day trial, as today.
2. When they pay, outside the app, the admin sets their plan.
3. The admin may extend a trial, or suspend and reactivate an account.

An organization is in one of three access states, worked out in one function
from its suspension date, its subscription and the current time:

| State | When |
|---|---|
| Suspended | the admin suspended it |
| Trial ended | its subscription is TRIALING and the trial end date has passed |
| Active | everything else |

Suspended wins if both apply. An organization with no subscription keeps the
trial limits, as today, and never expires.

### What a blocked organization experiences

Suspended and Trial ended behave the same way.

- **Web app:** its members see one notice page saying the account is suspended
  or the trial has ended, and to contact LyneSign. They can sign out, and switch
  to another organization if they belong to one. Nothing else works, including
  server actions and preview routes.
- **Screens:** the next sync returns no content, so each screen shows the
  LyneSign logo. A screen that is offline keeps playing what is on its card
  until it reconnects. Pairing, heartbeats and play records keep working, so the
  admin still sees which screens are online. No player update is needed.
- **Data:** nothing is deleted from the account. A blocked screen does clear the
  media saved on its card, as the player does for any content it no longer
  plays. After reactivating or extending, the screen keeps showing the logo until
  its files have downloaded again, which can take a while on a slow connection
  with a lot of video. Keeping the files would need a new signal in the sync and
  a player update on every installed device; blocking is rare enough that the
  download is the better cost.

## The admin area

Its own section at `/admin`, visible only to a super admin. Everyone else gets
"not found", on pages and on actions alike.

### Organizations list (`/admin`)

One row per organization: name, plan, access state, trial end date, screens
online and total, users, storage used against its limit, date created.

### Organization page (`/admin/organizations/[id]`)

The same facts, the members with their roles, and these actions:

- **Change plan:** to Starter, Growth or Enterprise. The subscription becomes
  ACTIVE with no trial end date. It is created if there is none. A plan below
  current usage is allowed: what exists keeps working, and the customer cannot
  add more.
- **Extend trial:** pick a new end date. Offered only for an organization that is
  on trial.
- **Suspend:** asks for confirmation and states how many screens will stop
  showing content.
- **Reactivate:** lifts a suspension.
- **Open:** see below.

### Open a customer's account

**Open** puts the admin inside that organization, on the normal dashboard, with
full permissions. A banner across every page says which organization they are in
and has a **Leave** button that returns to the organization's admin page.

- The choice of organization is held in its own cookie, separate from the
  switcher's. It is honoured only for a super admin, checked against the
  database on each request, and it is ignored for everyone else.
- The admin is not added as a member. They do not appear in the customer's users
  list or count against its user limit.
- A blocked organization can still be opened, so the admin can help with it.
- Signing out ends the visit.

### Signing in

The super admin is a separate account (`admin@lynesign.local` in development)
that belongs to no organization. After signing in it lands on `/admin`. A super
admin with no organization and no open visit is sent there from any app page,
instead of to onboarding.

### Record

Change plan, extend trial, suspend, reactivate, open and leave each write an
activity log entry against that organization. Changes made during a visit are
logged by the existing actions under the admin's account. In the customer's
recent activity, entries made by a super admin who is not a member read as
"LyneSign support".

## Approaches considered

**How accounts are run**

- **By hand (chosen).** Smallest build that gives real control. The owner must
  act when a customer pays or stops paying.
- **Stripe now.** Payments run themselves, but it is a much larger build before
  there are paying customers to serve.
- **View only.** Quickest, but leaves plans and suspension to database edits.

**How "Open" works**

- **Reuse the existing pages (chosen).** Every feature works at once. It widens
  how the active organization is chosen, which is the sensitive part and needs
  its own tests.
- **Rebuild management pages under `/admin`.** Customer pages stay untouched, but
  everything exists twice and drifts apart.
- **Add the admin as a member of each organization.** No new access path, but it
  clutters customers' user lists, uses their user limit and leaves no clear
  record of visits.

## Constraints

- Reads across organizations use the unscoped database client, from one module
  that refuses anyone who is not a super admin. Organization pages keep using the
  tenant-scoped client, and the existing row level security stays as it is.
- The block is applied where every page, action and preview route already passes
  (`requireOrg`), and in the player sync route. It is not repeated per page.
- One schema change: a suspension date on the organization.
- The admin pages use the existing app shell and components.

## Effect on current data

Turning on the trial rule blocks any organization whose trial has already ended.
In the development database Costa Signage Co is on Growth, so it and its screen
are unaffected.

## Proof it works

Automated tests for:

- a non super admin gets "not found" on every admin page and action;
- the support cookie does nothing for a normal user;
- suspended and expired organizations are refused in pages, actions and preview
  routes, and their screens get no content;
- reactivating and extending restore both, with screens downloading their files
  again;
- open and leave, and what each writes to the activity log;
- the existing tenant isolation suite still passes.

Then in the browser: suspend an organization, watch its screen show the logo,
reactivate it and watch content return.

## Left to the builder

Table layout, sorting and search, how the list counts are queried, and the exact
wording of the notice and confirmation.

## Addition: free accounts (approved 2026-12-27)

Why: to help non-profit organizations by giving them the service at no cost.

- On the organization page the admin picks Starter, Growth or Enterprise, ticks "Free (100% discount)" and gives a reason.
- A free account is active with no trial end, so it never ends like a trial. It can still be suspended.
- The admin list and organization page show the plan as free, with the reason. The customer's Billing page shows free, not the reason.
- Free lasts until switched off. Switching it off leaves the same plan as a paying account.
- Each change is logged. Future billing must never charge a free account.
- Not included: expiry dates and partial discounts.

Approaches considered:
1. A separate free plan: simple to show, but one set of limits for every organization.
2. A free switch on a paid plan (chosen): any size, and the limits stay as they are.
3. A discount percentage: nothing to apply it to until payments exist.
