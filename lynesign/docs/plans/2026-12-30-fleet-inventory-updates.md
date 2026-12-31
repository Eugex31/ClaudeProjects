# Fleet Inventory and Remote Update Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LyneSign's team sees every Pi and TV it owns, assigns, restarts and updates them from Admin, and a shipped Pi is set up on site with Wi-Fi and a license code.

**Architecture:** A Pi gets its own key, separate from any screen. Every minute it checks in; the reply names its screen (with a fresh screen token when it needs one), a pending command and a release that is due. Content sync and play records stay as they are, on top of the screen token. A small root helper on the Pi does the only privileged work: install a signed release, set the time zone, join Wi-Fi, reboot.

**Tech Stack:** Next.js 16 App Router, Prisma 6 and PostgreSQL, Vitest, Playwright, the React/Node player in `player/`, `node:crypto` Ed25519, systemd, NetworkManager.

**Spec:** `docs/specs/2026-12-30-fleet-inventory-updates-design.md`

## Global Constraints

- The Pi only connects out. Nothing is opened on the customer's network.
- A Pi keeps playing as it does today when the internet or LyneSign is unreachable.
- One build for Pi 4 and Pi 5. The Pi 4 has no clock battery: the server decides when something is due, and the Pi times waits with a monotonic clock.
- Customers see no new pages or wording. `Device`, `LicenseCode`, `Tv` and `Release` are platform tables: no `organizationId`, no row level security.
- Platform permissions: `devices.view` all team roles; `devices.manage` Owner and Manager; `releases.publish` Owner only. Every change writes a platform audit entry.
- License code: 12 characters of the pairing alphabet, shown once as `XXXX-XXXX-XXXX`, stored hashed, valid until used or cancelled. Screen pairing codes stay 8 characters.
- Check-in every 60 seconds. A command not collected within 15 minutes is dropped.
- A release installs between 02:00 and 03:59 in the screen's time zone, at once for an unassigned Pi or "install now". A location on time zone `UTC` cannot be assigned a Pi.
- A new release has 10 minutes with the server reachable to show its page and check in, or the old one returns. A failed release is never retried by itself.
- The signing private key never goes to the server or the repository.
- An enrolled Pi uses `https`, except to `localhost`, `*.local` and private network addresses.
- Commands run without a shell, with arguments as an array.
- No em dashes or emojis in code, comments, UI copy or docs.
- Branch `fleet`. Tests use the `lynesign_test` database only:
  `DATABASE_URL="postgresql://lynesign_app:lynesign@localhost:5433/lynesign_test?schema=public"`.
- A new importer of `@/lib/db/root` goes on the allow-list in `eslint.config.mjs` and in the comment in `src/lib/db/root.ts`.

## Review Focus

- The reply carrying a new screen token is lost: the next check-in hands out another and the screen plays. (Task 2)
- A customer asks for a new pairing code on a screen a LyneSign Pi holds: the Pi keeps playing. (Task 2)
- Power is cut at any point of an install: the Pi boots a whole, working version. (Task 6)
- A Wi-Fi password or name with spaces, quotes or `$`: it joins, and nothing is run by a shell. (Task 6)
- The server is down for hours right after an update: a good release is not rolled back. (Task 6)

---

### Task 1: Devices, license codes and enrolment

**Files:**
- Create: `src/lib/platform/devices.ts`, `src/lib/devices/types.ts`, `src/app/api/player/enroll/route.ts`, migration `prisma/migrations/20261230090000_devices/`
- Modify: `prisma/schema.prisma`, `src/lib/platform/permissions.ts`, `src/lib/pairing.ts`, `eslint.config.mjs`, `src/lib/db/root.ts`
- Test: `src/lib/platform/devices.test.ts`, `src/app/api/player/enroll/enroll.test.ts`, `src/lib/platform/permissions.test.ts`

**Interfaces:**
- Produces models:
  - `Device { id, serial @unique, tag?, notes?, keyHash? @unique, screenId? @unique (Screen, onDelete SetNull), lastSeenAt?, report Json?, releaseId?, installNow, command?, commandAt?, retiredAt?, enrolledAt }`
  - `LicenseCode { id, codeHash @unique, hint, screenId?, createdByUserId, createdAt, usedAt?, cancelledAt?, deviceId? }`
  - `Tv { id, make, model, sizeInches?, serial?, notes?, deviceId? @unique, createdAt }`
- Produces: `generateLicenseCode(): string`, `normalizeCode(raw: string): string` (uppercase, no spaces or dashes)
- Produces: `ScreenTarget = { screenId: string } | { locationId: string; name: string }` and `screenFor(target): Promise<{ screenId: string } | { error: string }>`, which creates the new screen under the customer's plan limit and refuses a location on `UTC` with "Set the location's time zone first."
- Produces: `createLicenseCode(target: ScreenTarget | null): Promise<{ code: string } | { error: string }>`, `cancelLicenseCode(id): Promise<{ error?: string }>`
- Produces: `enrolDevice(input: { code: string; serial: string; screenToken: string | null }): Promise<{ deviceKey: string } | null>`
- Produces: `deviceFromKey(key: string): Promise<Device | null>`
- Produces: `POST /api/player/enroll` `{ code, serial, screenToken? }` answers 200 `{ deviceKey }`, 404 for an unknown, used or cancelled code

- [ ] Write failing tests:

```ts
expect(generateLicenseCode()).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
expect(normalizeCode(" abcd-efgh-jklm ")).toBe("ABCDEFGHJKLM");
```

Enrolment: a good code makes a device and returns a key whose hash, not the key, is stored; the same code again answers 404; a cancelled code answers 404; a code made for a screen links the device to it; with the current `screenToken` of a screen the device is linked to that screen (and the code's own screen is ignored); a serial already known keeps its row, notes and tag and gets a new key, a retired one is revived; a screen held by another device moves to the new one. `createLicenseCode` refuses Support, creates the screen for a new target and returns the plan limit's message or the time zone message when it cannot. Permissions table: the three new permissions per role.

- [ ] Run them; they fail.
- [ ] Implement. `keyHash` and `codeHash` use `hashDeviceToken`. `serial` is 1 to 64 of `[A-Za-z0-9-]`.
- [ ] Run tests, typecheck, lint; they pass.
- [ ] Commit `feat: devices, license codes and enrolment`

### Task 2: Check-in

**Files:**
- Create: `src/lib/devices/checkin.ts`, `src/app/api/player/checkin/route.ts`
- Modify: `src/lib/devices/types.ts`, `src/app/(app)/screens/actions.ts` (`regeneratePairingCode`), `src/app/api/player/pair/route.ts`
- Test: `src/app/api/player/checkin/checkin.test.ts`, `src/app/(app)/screens/screens.test.ts`, `src/app/api/player/player.test.ts`

**Interfaces:**
- Consumes: `deviceFromKey`, `Device`
- Produces: `POST /api/player/checkin` with `Authorization: Bearer <deviceKey>` and a `DeviceReport` body, answering a `CheckInReply`
- Produces (types only, the player imports them):

```ts
type DeviceReport = {
  serial: string; model: string; osVersion: string; playerVersion: string;
  uptimeSeconds: number; temperatureC: number | null; throttled: number | null;
  freeBytes: number | null;
  network: { type: "ethernet" | "wifi" | "none"; ip: string | null };
  tv: { make: string; model: string; width: number; height: number } | null;
  screenId: string | null; failedVersion: string | null;
};
type CheckInReply = {
  ok: true;
  screen:
    | { kind: "keep" }
    | { kind: "none" }
    | { kind: "use"; screenId: string; deviceToken: string; pollIntervalSeconds: number };
  timeZone: string | null;
  command: "restart-player" | "reboot" | null;
  release: { id: string; version: string; url: string } | null;
};
```

- Produces: `checkIn(device: Device, report: DeviceReport, now: Date): Promise<CheckInReply>` (`release` is null until Task 5)

- [ ] Write failing tests: unknown or retired key answers 401; a report over 8 KB or malformed answers 400 and leaves `lastSeenAt`; a good one stores `report` and `lastSeenAt`; no screen gives `none`; assigned and `report.screenId` null or different gives `use` with a token that the existing sync accepts; `report.screenId` equal gives `keep`; two `use` replies in a row, only the second token works; `timeZone` is the screen's location's; a command younger than 15 minutes is returned once and then cleared; an older one is cleared and not returned; a screen deleted by its customer gives `none`.
- [ ] Pairing tests: `regeneratePairingCode` on a screen a device holds keeps `deviceTokenHash` and `status`; on any other screen it behaves as today; pairing a player with that code unlinks the device (`screenId` null) and the new token works.
- [ ] Run them; they fail. Implement. Run tests, typecheck, lint; they pass.
- [ ] Commit `feat: device check-in`

### Task 3: Admin pages for devices and TVs

**Files:**
- Create: `src/lib/platform/tvs.ts`, `src/lib/validation/devices.ts`, `src/app/admin/devices/{page,actions}.ts(x)`, `src/app/admin/devices/devices-view.tsx`, `src/app/admin/devices/[id]/{page,device-view}.tsx`, `src/app/admin/tvs/{page,actions}.ts(x)`, `src/app/admin/tvs/tvs-view.tsx`
- Modify: `src/lib/platform/devices.ts`, `src/app/admin/layout.tsx`, `src/components/app/nav-sidebar.tsx`
- Test: beside each, in the style of `src/app/admin/breaks/*.test.tsx`

**Interfaces:**
- Produces: `listDevices(filter?: { organizationId?: string; status?: DeviceState; version?: string })`, `deviceDetail(id)`, `assignDevice(id, target: ScreenTarget)` (through `screenFor`), `unassignDevice(id)`, `sendCommand(id, command)`, `retireDevice(id)`, `saveDeviceDetails(id, { tag, notes })`, `listTvs()`, `saveTv(formData)`; each returns `{ error?: string }` when it changes something
- Produces: `DeviceState = "online" | "offline" | "retired"`; online means seen within 3 minutes. "In stock" is not retired and no screen.

- [ ] Write failing tests: the list shows totals (all, online, offline, in stock, retired) and columns serial, tag, customer, location, screen, player version, last seen, status; filters by customer, status, version; Support sees it and has no actions; assigning with a new screen uses the customer's plan limit and returns its message when full; a location on `UTC` is refused with "Set the location's time zone first."; assigning a screen another device holds moves it; retiring clears `keyHash`, `screenId` and the screen's `deviceTokenHash`; a new license code is shown once, with an optional customer, location and new or existing screen; TVs can be added, edited and linked to one device; the device page shows the reported TV beside the entered one; every change writes an audit entry.
- [ ] Run them; they fail. Implement with the existing `DataTable`, `PageHeader`, `Heading` and dialog components; nav entries "Devices" and "TVs" for `devices.view`.
- [ ] Run tests, typecheck, lint; they pass.
- [ ] Commit `feat: admin devices and TVs`

### Task 4: The player enrols and checks in

**Files:**
- Create: `player/agent/fleet.ts`, `player/agent/report.ts`
- Modify: `player/agent/agent.ts`, `player/agent/server-client.ts`, `player/agent/local-server.ts`, `player/agent/main.ts`, `player/shared/protocol.ts`, `player/build.mjs`, `player/page/app.tsx`, `player/page/pair-form.tsx`
- Test: `player/agent/fleet.test.ts`, `player/agent/report.test.ts`, `player/agent/agent.test.ts`, `player/page/app.test.tsx`

**Interfaces:**
- Consumes: enrol and check-in routes, `DeviceReport`, `CheckInReply`
- Produces on the agent: `screen(): { screenId: string; token: string } | null`, `adopt(serverUrl, pairing: PairResponse): Promise<void>` (another screen erases content and records first), `drop(): Promise<void>`
- Produces: `createFleet(deps) => { load(), enrol(serverUrl, code), checkInOnce(), enrolled(): boolean }`; the key is kept in `identity.json`, which unpairing never removes
- Produces: `PlayerState` gains `{ status: "waiting"; serial: string }`; `unpaired` gains `serial`
- Produces: build settings `__PLAYER_VERSION__` (`YYYYMMDD.HHMM` UTC, `dev` unbuilt) and `__SERVER_URL__` (from `LYNESIGN_SERVER_URL`, may be empty)
- Produces: `requestHelper(dataDir, request: HelperRequest)` writing `request.json`; `HelperRequest = { action: "install"; file: string } | { action: "timezone"; zone: string } | { action: "wifi"; ssid: string; password: string } | { action: "reboot" }`

- [ ] Write failing tests: a 12 character code (with or without dashes) enrols and an 8 character one pairs, through the same form and `/pair`; a paired player given a license code enrols with its screen token and keeps playing; `/pair` with an empty `serverUrl` uses the stored or built-in address; an `http` address to a public host is refused for a license code; the server address is prefilled from the build; `use` adopts and syncs, `keep` changes nothing, `none` drops content and shows "Waiting to be set up" with the serial; a failed or unreadable check-in changes nothing; `restart-player` ends the program (injected `exit`), `reboot` and a changed time zone write a helper request; the serial is read from `/sys/firmware/devicetree/base/serial-number`, or `LYNESIGN_PLAYER_SERIAL`; report readers each return null when their source is missing (temperature, throttle flags, free space, network, EDID), and EDID bytes give maker, model and resolution.
- [ ] Run them; they fail. Implement. A second timer in `main.ts` checks in every 60 seconds.
- [ ] Run tests, typecheck, lint, `npm run player:build`; they pass.
- [ ] Commit `feat: the player enrols and checks in`

### Task 5: Signed releases

**Files:**
- Create: `src/lib/releases/format.ts`, `src/lib/platform/releases.ts`, `src/app/admin/releases/{page,actions}.ts(x)`, `src/app/admin/releases/releases-view.tsx`, `scripts/release-keys.mjs`, `scripts/player-release.ts`, `player/release-key.pub`, migration `20261230100000_releases/`
- Modify: `prisma/schema.prisma` (`Release`), `src/lib/devices/checkin.ts`, `package.json` (`release:keys`, `player:release`), `.gitignore`, `src/app/admin/layout.tsx`, `src/app/admin/devices/[id]/device-view.tsx`
- Test: `src/lib/releases/format.test.ts`, `src/lib/platform/releases.test.ts`, checkin tests

**Interfaces:**
- Produces (node built-ins only, the Pi helper bundles it): `packRelease(version, files: { path: string; mode: number; data: Buffer }[], privateKeyPem): Buffer`, `openRelease(bytes, publicKeyPem): { version: string; files: {...}[] }` (throws)
- Produces: `Release { id, version @unique, storageKey, sizeBytes, createdAt }`
- Produces: `startReleaseUpload(sizeBytes)`, `publishRelease(key)`, `listReleases()`, `offerRelease(releaseId, to: string[] | "all", installNow: boolean)`
- `player:release` builds, then writes `player/release/<version>.lsrelease`, signed with the key at `LYNESIGN_RELEASE_KEY` (default `~/.lynesign/release-key.pem`). `release:keys` writes that key and `player/release-key.pub`, and never overwrites one.
- The server reads the public key from `LYNESIGN_RELEASE_PUBLIC_KEY`, else `player/release-key.pub`.

- [ ] Write failing tests: pack then open round trips; a changed byte, another key, a path with `..`, an absolute path or one outside `agent.mjs`, `kiosk.sh`, `splash.png`, `page/` all throw; publishing a bad or over 20 MB file is refused and its upload deleted; only an Owner can publish or offer; offering to "all" skips retired devices; check-in returns `release` when the Pi is unassigned, or `installNow`, or its local hour is 2 or 3 (test 01:59, 02:00, 03:59, 04:00 in `America/New_York`), and never when it already runs that version or reports it as `failedVersion`; the device page shows "Update failed" then.
- [ ] Run them; they fail. Implement. Upload goes to storage through a presigned URL, as media does.
- [ ] Commit the public key from `release:keys` only after the controller has confirmed where the private key is kept.
- [ ] Run tests, typecheck, lint; they pass.
- [ ] Commit `feat: signed player releases`

### Task 6: The helper on the Pi

**Files:**
- Create: `player/helper/main.ts`, `player/helper/actions.ts`, `player/helper/trial.ts`
- Modify: `player/build.mjs` (`dist/helper.mjs`, `dist/release-key.pub`), `player/install.sh`, `player/agent/fleet.ts`
- Test: `player/helper/actions.test.ts`, `player/helper/trial.test.ts`, `player/agent/fleet.test.ts`

**Interfaces:**
- Consumes: `HelperRequest`, `openRelease`
- Layout: `/opt/lynesign-player/releases/<version>/`, `current` a link to one of them, `helper.mjs` and `release-key.pub` beside them, root owned. The service runs `current/agent.mjs`; the desktop runs a stable `kiosk.sh` that execs `current/kiosk.sh`.
- Produces: `runRequest(request, deps)` and `watchTrial(deps)`, with every command, path, clock and reachability check injected. Trial state in `/var/lib/lynesign-player-helper/trial.json`: `{ version, previous, boots }`. The agent writes `healthy.json` `{ version }` after a good check-in while its page is alive.

- [ ] Write failing tests: an install writes the whole version beside the old one, flushes it, then moves `current` in one rename, then reboots; a bad signature installs nothing; a stop injected after each step leaves `current` on a whole version; healthy within 10 minutes of reachable time clears the trial; 10 reachable minutes without it moves back, records `failedVersion` and reboots; unreachable time does not count; a third boot without healthy moves back; an unknown action or time zone is refused; Wi-Fi runs `nmcli device wifi connect <ssid> password <password>` as an argument array, with `My "Home" $1` passed through unchanged; the request file is removed before it is acted on; releases other than current and previous are deleted.
- [ ] Run them; they fail. Implement. On Windows the tests link directories as junctions.
- [ ] Agent: on `reply.release`, download to `incoming/<version>.lsrelease`, then request `install`; report `failedVersion`.
- [ ] `install.sh`: install into the new layout, moving an existing flat install; add `lynesign-helper.path` and `.service` for requests and a boot service for the trial.
- [ ] Run tests, typecheck, lint, `npm run player:build`; they pass.
- [ ] Commit `feat: the Pi installs signed releases and rolls back`

### Task 7: Setting up on site

**Files:**
- Create: `player/page/setup-screen.tsx`, `player/agent/wifi.ts`
- Modify: `player/page/app.tsx`, `player/page/pair-form.tsx`, `player/agent/local-server.ts`, `player/shared/protocol.ts`
- Test: `player/page/setup-screen.test.tsx`, `player/agent/wifi.test.ts`

**Interfaces:**
- Produces: `GET /networks` answers `{ networks: { ssid: string; signal: number }[] }` from `nmcli`, strongest first, names once, unnamed left out; `POST /wifi` `{ ssid, password }` (with the `x-lynesign-player` header) requests the helper and answers when the Pi is connected, or with "That password did not work."
- Produces: `PlayerState` `unpaired` gains `connected: boolean`

- [ ] Write failing tests: not connected shows the network list and password, connected goes straight to the license code; a wrong password keeps the form with the message; a network cable skips Wi-Fi; on a playing screen, a key press opens the Wi-Fi form only while offline, and Escape closes it; `ssid` over 32 bytes or a password under 8 or over 63 characters is refused (an open network takes none).
- [ ] Run them; they fail. Implement, keyboard only, large text for a TV.
- [ ] Run tests, typecheck, lint; they pass.
- [ ] Commit `feat: set up a Pi on site with Wi-Fi and a license code`

### Task 8: Shipping settings, journey and docs

**Files:**
- Modify: `player/install.sh`, `player/README.md`, `docs/architecture.md`, `.env.example`
- Create: `src/test/e2e/fleet.spec.ts`

- [ ] `install.sh`: `sudo bash install.sh [CODE] [--ship]`. A code is sent to the local `/pair`. `--ship` turns SSH off. Always: `unattended-upgrades` for Debian security with reboot at 03:00, a nightly timer for `apt-get install --only-upgrade chromium`, kernel and firmware packages left alone, and `rpi-connect` installed (check the package name in Raspberry Pi's documentation).
- [ ] README: preparing a Pi at the bench (install, `--ship`, own password, sign into Connect with a single-use key, name it by serial), setting up on site, publishing a release, keeping a copy of the signing key. `docs/architecture.md`: the device identity, check-in, releases and helper.
- [ ] E2E with the built player: an Owner makes a license code, the player is set up with it, the device appears, is assigned a new screen and plays its playlist; then it is retired and stops.
- [ ] Run `npm run typecheck`, `npm run lint`, `npm run test`, `npm run player:build`, `npx playwright test`; all pass.
- [ ] Commit `feat: shipping settings, fleet journey and docs`

### After the build: proven on the real Pi

Needs the user and the Pi 4: an update installs; a deliberately broken release rolls back; pulling power during an update leaves a working player; with no network the Pi is set up on the TV alone; the Pi installed today enrols with a code; moving it to another screen changes what it shows.
