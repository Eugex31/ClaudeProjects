# Screen Breaks and Sponsored Weather Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screens show a sponsored local weather card between their content.

**Architecture:** The sync response carries a `breaks` plan beside the content, so the content loop and its key are untouched. The server fetches and caches weather per place; the player's agent decides on a jump-free clock what is still current, and the page slots a break in between two items.

**Tech Stack:** Next.js 16 App Router, Prisma 6 and PostgreSQL, Vitest, Playwright, the React/Node player in `player/`, US National Weather Service API.

**Spec:** `docs/specs/2026-12-28-screen-breaks-weather-design.md`

## Global Constraints

- US screens only. A location outside the US, or with no match, gets no weather.
- Weather comes from `api.weather.gov`, fetched by the server, never by the Pi. User-Agent `LyneSign-signage`, overridable with `WEATHER_USER_AGENT`; never put a person's email in it.
- One forecast per place, refreshed at most every 30 minutes. A forecast fetched more than 3 hours ago is never shown.
- A break: at the end of the item playing once 3 minutes have passed since the last one, lasting 15 seconds. Never cuts an item short. Playlist content only, never canvas or an idle screen.
- Settings bounds: every 1 to 60 minutes; 5 to 60 seconds.
- Breaks are on by default for every screen. Customer roles with `screen.update` switch them.
- Platform permission `breaks.manage`: Owner and Manager. Not Support.
- Sponsor logos: PNG or JPEG, 500 KB at most, checked by their first bytes. No SVG.
- A break must never black the screen: no weather means no break.
- A player that has restarted shows no weather until a sync succeeds.
- No em dashes or emojis in code, comments, UI copy or docs.
- Branch `screen-breaks`. Tests use the `lynesign_test` database only:
  `DATABASE_URL="postgresql://lynesign_app:lynesign@localhost:5433/lynesign_test?schema=public"`.

## Review Focus

- A city typed as "saint petersburg " for "St. Petersburg city": it still matches. (Task 1)
- The weather service is down, slow or sends half a forecast: content plays on, sync still answers within seconds. (Task 2)
- A Pi restarted with no internet: no weather, rather than weather of unknown age. (Task 5)
- Breaks switched off mid-loop: no more breaks, and the content does not restart. (Task 5)
- A play-record batch sent twice: a sponsor's count does not double. (Task 6)

---

### Task 1: Places and location addresses

**Files:**
- Create: `scripts/build-places.mjs`, `src/lib/places/us-places.json` (generated, committed), `src/lib/places/index.ts`, `src/lib/places/us-states.ts`
- Create: migration `prisma/migrations/20261228090000_location_matched_place/`
- Modify: `prisma/schema.prisma` (`Location.matchedPlace String?`), `src/lib/validation/locations.ts`, `src/app/(app)/locations/actions.ts`, `src/app/(app)/locations/page.tsx`, `src/components/app/location-form.tsx`, `next.config.ts` only if the JSON needs tracing
- Test: `src/lib/places/index.test.ts`, `src/app/(app)/locations/locations.test.ts`

**Interfaces:**
- Produces: `lookupPlace(city: string, state: string): { latitude: number; longitude: number; label: string } | null` (label like `Winter Haven, FL`)
- Produces: `US_STATES: { code: string; name: string }[]` (50 states, DC, PR)
- Produces: `updateLocation(pageOrganizationId: string, locationId: string, formData: FormData): Promise<{ error?: string }>` gated `requireRole("location.update")`

**Input file:** `2025_Gaz_place_national.txt` (pipe delimited; columns `USPS`, `NAME`, `LSAD`, `ALAND`, `INTPTLAT`, `INTPTLONG`), from `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip` (1.2 MB). The controller downloads it once, with the user's approval, and gives its path at dispatch. The script takes the path as its argument.

- [ ] Write failing tests:

```ts
expect(lookupPlace("Winter Haven", "FL")).toMatchObject({ label: "Winter Haven, FL" });
expect(lookupPlace("Winter Haven", "FL")!.latitude).toBeCloseTo(28.0, 0);
expect(lookupPlace("  saint petersburg ", "fl")?.label).toBe("St. Petersburg, FL");
expect(lookupPlace("Nowhereville", "FL")).toBeNull();
expect(lookupPlace("Winter Haven", "")).toBeNull();
```

Action tests: creating a location with city and state stores `latitude`, `longitude`, `matchedPlace`, `countryCode: "US"`; an unknown city stores none of the first three; `updateLocation` changes the city and re-matches, clears the match when the city is removed, refuses another organization's id, refuses a parent that is itself or its own descendant, and refuses a role without `location.update`.

- [ ] Run them; they fail.
- [ ] Build the data and the lookup. Matching ignores case, periods and extra spaces, treats "saint" as "st", and strips the legal suffix (`city`, `town`, `village`, `borough`, `CDP`, `municipality`, `(balance)`). Two places of one name in a state: an incorporated one beats a CDP, then the larger land area.
- [ ] Form: add City, State (select of `US_STATES` plus "Outside the US"). Add "Edit" per row for roles with `location.update`, the same dialog prefilled. The table gets a "Weather" column: the matched place, or "No weather: add a city and state".
- [ ] Run the tests, typecheck and lint; they pass.
- [ ] Commit `feat: match US locations to map coordinates`

### Task 2: Weather

**Files:**
- Create: `src/lib/weather/types.ts`, `src/lib/weather/nws.ts`, `src/lib/weather/cache.ts`, `src/lib/weather/view.ts`
- Create: migration `prisma/migrations/20261228100000_weather_forecast/`
- Modify: `prisma/schema.prisma`, `eslint.config.mjs` (allow `cache.ts` to import the root client), `.env.example`
- Test: beside each file

**Interfaces:**
- Consumes: `lookupPlace` (Task 1)
- Produces, in `types.ts` (type-only, the player imports it):

```ts
export type WeatherIcon = "sun" | "moon" | "partly" | "cloud" | "rain" | "storm" | "snow" | "fog";
export type ForecastHour = { at: string; date: string; label: string; temperature: number; condition: string; icon: WeatherIcon };
export type ForecastDay = { date: string; label: string; high: number | null; low: number | null; icon: WeatherIcon };
export type WeatherCard = { place: string; unit: "F" | "C"; fetchedAt: string; hours: ForecastHour[]; days: ForecastDay[] };
export type WeatherView = {
  place: string; unit: "F" | "C";
  now: { temperature: number; condition: string; icon: WeatherIcon };
  today: { high: number | null; low: number | null };
  hours: { label: string; temperature: number }[];
  days: { label: string; high: number | null; low: number | null; icon: WeatherIcon }[];
};
```

- Produces: `nwsForecast(latitude, longitude, fetchImpl?): Promise<{ timeZone: string; hours: ForecastHour[]; days: ForecastDay[] }>` in Fahrenheit; throws on any unusable answer
- Produces: `weatherFor(location: Location, now: Date, deps?): Promise<{ card: WeatherCard; timeZone: string } | null>`
- Produces: `viewOf(card: WeatherCard, now: Date): WeatherView | null` (pure)
- Table `WeatherForecast { key String @id; timeZone String?; data Json?; fetchedAt DateTime?; attemptedAt DateTime }`, key `"lat,lon"` to 4 decimals. No `organizationId`.

- [ ] Write failing tests. `nwsForecast`, with a fake fetch serving fixtures for `/points/{lat},{lon}`, `forecastHourly` and `forecast`: labels like `1 PM` and `Tue` come from the offset in each period's `startTime`, not the server's zone; day periods give highs, night periods lows; "Mostly Cloudy" is `cloud`, "Partly Sunny" is `partly`, "Chance Showers And Thunderstorms" is `storm`, a clear night is `moon`; a 404, a non-JSON body and a period without a temperature each throw.
- [ ] `weatherFor`: a second call within 30 minutes does not fetch; after 30 minutes it does; a failed or 5 second slow fetch returns the old card if under 3 hours old, else null, and does not retry for 5 minutes; twenty calls at once fetch once; a location with a city and state but no coordinates is matched and saved; a non-US location returns null without fetching; a `temperatureUnit` of `C` converts (32F is 0C).
- [ ] `viewOf`:

```ts
// fetched 13:00, hours 13:00 to 20:00
expect(viewOf(card, at("13:30"))!.hours.map((h) => h.label)).toEqual(["2 PM","3 PM","4 PM","5 PM","6 PM"]);
expect(viewOf(card, at("15:10"))!.now.temperature).toBe(card.hours[2].temperature);
expect(viewOf(card, at("16:01"))).toBeNull(); // more than 3 hours old
```

Also: `today` is the day of the current hour, and is left out of `days`, which holds the next 5.

- [ ] Run; fail. Implement. Run; pass. Commit `feat: weather for a location from the National Weather Service`

### Task 3: Sponsors and break settings

**Files:**
- Create: `src/lib/platform/sponsors.ts`, `src/app/admin/breaks/{page.tsx,breaks-view.tsx,actions.ts}`
- Create: migration `prisma/migrations/20261228110000_sponsors/`
- Modify: `prisma/schema.prisma`, `src/lib/platform/permissions.ts`, `src/app/admin/layout.tsx` (nav "Breaks" for `breaks.manage`), `eslint.config.mjs`
- Test: beside each file

**Interfaces:**
- Tables, neither with `organizationId`:
  `Sponsor { id; name; logoId String @unique; logoKey; startsOn @db.Date; endsOn @db.Date; states String[]; enabled Boolean @default(true); createdAt }`
  `BreakSettings { id String @id; everyMinutes Int @default(3); seconds Int @default(15) }` (one row, id `platform`)
- Produces: `breakSettings(): Promise<{ everyMinutes: number; seconds: number }>` (defaults with no row; no permission check, sync uses it)
- Produces: `activeSponsors(state: string | null, date: string): Promise<{ id: string; name: string; logoId: string; logoKey: string }[]>` (no permission check, ordered by `createdAt`)
- Produces, each calling `requirePlatform("breaks.manage")`: `listSponsors()`, `saveSponsor(formData)`, `setSponsorEnabled(id, enabled)`, `saveBreakSettings(everyMinutes, seconds)`, all changes answering `{ error?: string }`
- `logoId` is new for every uploaded logo and matches `^[a-z0-9]+$` (the player names files by it)

- [ ] Write failing tests: Support and signed-out callers are refused every guarded function; a sponsor needs a name, a logo when new, and `endsOn` not before `startsOn`; an SVG, a text file named `.png` and a 600 KB image are refused; states must be codes in `US_STATES`; `activeSponsors("FL", "2026-12-28")` includes the first and last day, everywhere sponsors and Florida ones, and excludes disabled, other states and out of date; a null state gets only everywhere sponsors; settings outside the bounds are refused; each change writes a platform audit entry (`sponsor.create`, `sponsor.update`, `breaks.settings`, `organizationId` null).
- [ ] Run; fail. Implement. The page: settings form, sponsor table (logo, name, dates, where, on/off), add and edit dialog. Match the admin Team page's components. Logos go up through the server action and `storage.putObject` under `platform/sponsors/`.
- [ ] Run tests, typecheck, lint. Commit `feat: sponsors and break settings`

### Task 4: Breaks in the sync answer, and the screen switch

**Files:**
- Create: `src/lib/breaks/plan.ts`, `src/lib/breaks/types.ts`
- Create: migration `prisma/migrations/20261228120000_screen_breaks/`
- Modify: `prisma/schema.prisma` (`Screen.breaksEnabled Boolean @default(true)`), `src/app/api/player/sync/route.ts`, `src/app/(app)/screens/{actions.ts,page.tsx,screens-table.tsx}`, `eslint.config.mjs`
- Test: `src/lib/breaks/plan.test.ts`, the sync route test, the screens tests

**Interfaces:**
- Consumes: `weatherFor` (Task 2), `breakSettings`, `activeSponsors` (Task 3)
- Produces, in `types.ts` (type-only):

```ts
export type BreakSponsor = { id: string; name: string; logo: { mediaId: string; url: string } };
export type BreakPlan = { everySeconds: number; seconds: number; card: WeatherCard; sponsors: BreakSponsor[] };
```

- Produces: `breakPlanFor(screen, now): Promise<BreakPlan | null>`; the sync response gains `breaks: BreakPlan | null`
- Produces: `setScreenBreaks(pageOrganizationId, screenId, enabled): Promise<{ error?: string }>` gated `screen.update`

- [ ] Write failing tests: `breaks` is set only when the source has a playlist with items; null for canvas, idle, a blocked organization, `breaksEnabled: false`, and no weather; a sponsor's dates are judged on the date in the forecast's time zone; `logo.mediaId` is the sponsor's `logoId` with a signed URL; an error inside `breakPlanFor` is logged and sync still answers 200 with `breaks: null`; `setScreenBreaks` refuses a viewer and another organization's screen.
- [ ] Run; fail. Implement. The screens table gets a "Breaks" column: On or Off, a button for those who can update.
- [ ] Run tests, typecheck, lint. Commit `feat: send breaks to screens and switch them per screen`

### Task 5: The player shows breaks

**Files:**
- Create: `player/page/weather-card.tsx`
- Modify: `player/shared/protocol.ts`, `player/agent/{content.ts,agent.ts,server-client.ts}`, `player/page/{app.tsx,playlist-player.tsx}`
- Test: beside each file

**Interfaces:**
- Consumes: `BreakPlan` (Task 4), `viewOf` (Task 2)
- Produces:

```ts
export type PlayerBreaks = { everySeconds: number; seconds: number; weather: WeatherView; sponsors: { id: string; logoUrl: string }[] };
// PlayerState "ready" gains breaks: PlayerBreaks | null
// AiredReport gains sponsorId?: string
```

- `PlaylistPlayer` gains `breaks: PlayerBreaks | null` and `onBreakShown(sponsorId: string, startedAt: Date, seconds: number)`

- [ ] Write failing agent tests: breaks never change `contentKey`; `state().breaks.weather` follows the server's time carried forward on `uptime`, not the wall clock; it is null 3 hours after `fetchedAt` while offline; null after a restart until a sync succeeds; a sponsor appears only once its logo is on the card, as `/media/<logoId>`; logos survive `prune` while their sponsor is in the plan; a sync answer with `breaks` missing or malformed is still accepted for its content, with no breaks; `aired` with a `sponsorId` in the current or last plan queues a record with source `break`, and any other is ignored.
- [ ] Write failing page tests with fake timers: with 2 images of 100 s and `everySeconds: 180`, the card shows after the second image, for `seconds`, then the first image again; an item is never cut short; one video looping gets a break after a play once due; `breaks` turning null mid-loop stops further breaks without restarting the current item; sponsors take turns; with no sponsor the card has no "Sponsored by" and nothing is reported; a portrait window stacks the card.
- [ ] Run; fail. Implement. Card: place, temperature, condition, today's high and low, 5 hours, 5 days, "Sponsored by" with the logo. Own icons as inline SVG; black background like the rest of the player; sized in `vw`/`vh`.
- [ ] Run tests, typecheck, lint, `npm run player:build`. Commit `feat: player shows weather breaks`

### Task 6: Sponsor counts, the journey and the docs

**Files:**
- Create: migration `prisma/migrations/20261228130000_sponsor_plays/`, `src/test/e2e/breaks.spec.ts`
- Modify: `prisma/schema.prisma`, `src/lib/validation/analytics.ts`, `src/app/api/player/events/route.ts`, `src/lib/platform/sponsors.ts`, `src/app/admin/breaks/*`, `src/worker/jobs/prunePlaybackEvents.ts`, `README.md`, `docs/architecture.md`, `player/README.md`
- Test: the events route test, sponsors test, prune test

**Interfaces:**
- Table `SponsorPlay { id String @id; sponsorId (relation); screenId String; day @db.Date; airedAt; durationSeconds }`, no `organizationId`
- `playbackEventSchema.source` gains `break`; new `sponsorId` nullish
- Produces: `sponsorCounts(days = 30): Promise<{ sponsorId: string; day: string; count: number }[]>`, guarded

- [ ] Write failing tests: a `break` event makes a `SponsorPlay` and no `PlaybackEvent`; `day` is the date in the screen's forecast time zone, else the location's; the same batch twice counts once; an unknown `sponsorId` is dropped and the rest of the batch kept; counts are per sponsor per day; plays older than 400 days are pruned.
- [ ] Run; fail. Implement. The Breaks page shows each sponsor's total for 30 days and its days.
- [ ] e2e: the Owner adds a sponsor with a logo; a screen in Winter Haven syncs and gets `breaks` with that sponsor (the weather service is faked by seeding `WeatherForecast`); its play record appears in the count; switching the screen's breaks off makes the next sync answer `breaks: null`.
- [ ] Live check, because the tests use made-up answers: run `nwsForecast` once against the real service for Winter Haven, FL (28.02, -81.73). It returns hours and days with temperatures; if not, fix the reader and its fixtures.
- [ ] Docs: how breaks work, the new tables and migrations, the weather service, and that a Pi needs the player reinstalled.
- [ ] Run `npx vitest run`, `npx playwright test`, typecheck, lint. Commit `feat: count sponsor plays`
