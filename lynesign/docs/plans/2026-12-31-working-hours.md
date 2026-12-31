# Working hours and sleep: plan

Spec: `docs/specs/2026-12-31-working-hours-design.md`. Built in this session, test first.

1. `src/lib/hours/week.ts` (safe for server, browser and Pi): `Week`, `parseWeek`,
   `isOpen(week, timeZone, now)`, `ALL_DAY`.
2. Migration `working_hours`: `Location.hours`, `Screen.hours` (JSONB, null = not set).
3. Sync reply carries `hours: { timeZone, week } | null` (screen's own, else location's).
4. Pi agent: keeps the hours on the card, `asleep()` from a trusted clock only,
   plays and records nothing while asleep, `GET /power`.
5. Player page shows black while asleep. `kiosk.sh` turns HDMI and TV off and on,
   and keeps Chromium awake. Installer adds `wlr-randr` and `v4l-utils`.
6. Forms: location hours; a screen's own hours (Screens page and the Pi's page).
7. Full tests, review, browser check, then the real Pi. Ask before merge
   (merge needs a database backup, then the migration).
