# Admin dashboard and down alerts: plan

Spec: ../specs/2026-12-31-dashboard-alerts-design.md. Tests first, lynesign_test only.

1. `src/lib/alerts/down.ts`: the rule. `isDown(pi, now, ms)`, open for every minute of `ms`.
2. `DeviceOutage` table (snapshot of customer, location, screen) and migration.
3. `src/lib/alerts/watch.ts`: open and close outages, queue the emails in the same
   transaction. `watchClock` restarts the count after a gap. Run by the worker each minute.
4. Email bodies in `src/lib/email/templates.ts`, escaped.
5. `src/lib/platform/fleet-dashboard.ts`: counts, down now, last 7 days.
6. `/admin/dashboard` page and first nav entry.
7. Full tests, review, build, browser check.
