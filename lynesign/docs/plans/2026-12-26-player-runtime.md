# Player Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Raspberry Pi program that pairs with LyneSign, stores media on its card, plays it with or without internet, and reports what it is showing and what it played.

**Architecture:** A dependency-free Node program on the Pi talks to the server, keeps everything on the card and serves a local React page that full-screen Chromium displays. The canvas renderer moves into a shared component used by that page and the dashboard preview. The server gains asset ids in manifests, a "now playing" heartbeat and canvas play records.

**Tech Stack:** TypeScript, Node (target 18), Next.js 16, React 19, Prisma 6, Vite 5, esbuild, Vitest, Playwright.

**Spec:** `docs/specs/2026-12-26-player-runtime-design.md`

## Global Constraints

- Work on branch `player-runtime`, not `main`.
- No em dashes, emojis or exclamation points in code, comments, UI text or docs. Error messages end with a period.
- Built player output has no runtime npm dependencies. Agent bundle target is `node18`.
- Only new packages allowed: `vite` (^5.4) and `esbuild` as devDependencies.
- Only a `401` whose JSON body has `type: "unauthorized"` unpairs a device. Nothing else does.
- Event batches hold at most 500 events. Events older than 30 days are dropped, both sides.
- The device token never leaves the agent: not in logs, not in any local HTTP response.
- Every tenant read or write carries an `organizationId` condition, as the existing player routes do.
- Migrations: write `prisma/migrations/<name>/migration.sql` by hand, stop the dev server (Windows locks the Prisma engine), run `npx prisma migrate deploy && npx prisma generate`.
- `npm run test` truncates the dev database. Run scoped paths only. Start Postgres and MinIO first.
- Before every commit: `npm run typecheck` and `npm run lint` report no errors.
- End commit messages with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A shop router or captive portal answers with an HTML page (200 or 401). Expected: keep playing, stay paired. (Task 8)
2. Power is cut during a write. Expected: the agent starts, keeps pairing and last content, skips the torn record. (Task 6)
3. A download stops halfway. Expected: the partial file is never played and old content continues. (Task 7)
4. A large download takes longer than several check-ins. Expected: heartbeats continue, so the screen is not marked offline. (Task 8)
5. The server permanently rejects one queued batch. Expected: that batch is dropped and later ones still send. (Task 6)

---

### Task 1: Media asset ids in manifests

**Files:**
- Modify: `src/lib/player/manifest.ts`, `src/lib/player/canvas-manifest.ts`, `src/lib/player/canvas-preview.ts`
- Test: `src/lib/player/manifest.test.ts`, `src/lib/player/canvas-manifest.test.ts`

**Interfaces:**
- Produces: `ManifestItem.mediaAssetId: string`; `CanvasManifestFrame.image` and `.video` gain `mediaAssetId: string`; `CanvasManifest.background` becomes `{ color: string | null; imageUrl: string | null; mediaAssetId: string | null }`. `CanvasTree` media asset and `backgroundImage` types gain `id: string`.

- [ ] **Step 1: Add failing assertions**

```ts
// manifest.test.ts
expect(manifest[0].mediaAssetId).toBe("asset-1");
// canvas-manifest.test.ts
expect(imageFrame.image?.mediaAssetId).toBe("asset-img");
expect(videoFrame.video?.mediaAssetId).toBe("asset-vid");
expect(result.background.mediaAssetId).toBe("asset-bg");
expect(noBackground.background.mediaAssetId).toBeNull();
```

- [ ] **Step 2:** Run `npx vitest run src/lib/player/` and see them fail.
- [ ] **Step 3:** Fill the fields; add `id: true` to the three media `select`s in `buildCanvasManifest`. `background.mediaAssetId` is null whenever `imageUrl` is null. Update existing test fixtures with `id`.
- [ ] **Step 4:** Run `npx vitest run src/lib/player/ src/app/api/player/ src/app/api/canvas/`. All pass.
- [ ] **Step 5: Commit** `feat: include media asset ids in player manifests`

### Task 2: Canvas play records and a 30 day window

**Files:**
- Create: `prisma/migrations/20261226120000_playback_canvas/migration.sql`
- Modify: `prisma/schema.prisma`, `src/lib/validation/analytics.ts`, `src/app/api/player/events/route.ts`
- Test: `src/lib/validation/analytics.test.ts`, `src/app/api/player/events/events.test.ts`

**Interfaces:**
- Produces: events accept `source: "canvas"` and `canvasId?: string | null`; `PlaybackEvent.canvasId String?` with a `Canvas` relation (`onDelete: SetNull`) and `@@index([organizationId, canvasId, airedAt])`; `export const INGEST_LOOKBACK_DAYS = 30`.

- [ ] **Step 1: Failing tests**

```ts
// analytics.test.ts (replace the 7 day boundary cases)
expect(withinIngestWindow(daysBefore(now, 30), now)).toBe(true);
expect(withinIngestWindow(new Date(daysBefore(now, 30).getTime() - 1), now)).toBe(false);
// events.test.ts
it("stores a canvas airing with its canvas id");          // row.source "canvas", row.canvasId === canvas.id
it("stores null for another organization's canvas id");   // row.canvasId === null
```

- [ ] **Step 2:** Run both files, see them fail.
- [ ] **Step 3:** Migration, schema, `eventSource` gains `"canvas"`, route resolves `canvasId` like the other content ids. Fix the comments that say 7 days.
- [ ] **Step 4:** Apply the migration, run `npx vitest run src/lib/validation/analytics.test.ts src/app/api/player/events/`. All pass.
- [ ] **Step 5: Commit** `feat: record canvas airings and accept 30 days of backlog`

### Task 3: Now playing

**Files:**
- Create: `prisma/migrations/20261226120001_screen_now_playing/migration.sql`, `src/lib/validation/heartbeat.ts`, `src/lib/player/now-playing.ts`, `src/lib/player/now-playing.test.ts`, `src/app/api/player/heartbeat/heartbeat.test.ts`
- Modify: `prisma/schema.prisma`, `src/app/api/player/heartbeat/route.ts`, `src/app/(app)/screens/page.tsx`, `src/app/(app)/screens/screens-table.tsx`

**Interfaces:**
- Produces:
  - `heartbeatSchema`: `{ nowPlaying?: { source: "playlist"|"campaign"|"schedule"|"canvas"|"none"; playlistId?: string|null; canvasId?: string|null; campaignId?: string|null; scheduleRuleId?: string|null }; lowSpace?: boolean }`
  - `Screen` columns `nowPlaying Json?`, `nowPlayingAt DateTime?`, `lowSpace Boolean @default(false)`
  - `nowPlayingLabel(np: NowPlaying | null, names: { campaigns, rules, canvases, playlists: Map<string,string> }): string | null`

- [ ] **Step 1: Failing tests**

```ts
// now-playing.test.ts: campaign beats rule, rule beats canvas, canvas beats playlist
expect(nowPlayingLabel({ source: "campaign", campaignId: "c", playlistId: "p" }, names)).toBe("Campaign: Summer");
expect(nowPlayingLabel({ source: "schedule", scheduleRuleId: "r", playlistId: "p" }, names)).toBe("Schedule: Mornings");
expect(nowPlayingLabel({ source: "canvas", canvasId: "v" }, names)).toBe("Canvas: Lobby");
expect(nowPlayingLabel({ source: "playlist", playlistId: "p" }, names)).toBe("Playlist: Loop");
expect(nowPlayingLabel({ source: "none" }, names)).toBe("Nothing");
expect(nowPlayingLabel(null, names)).toBeNull();
expect(nowPlayingLabel({ source: "canvas", canvasId: "gone" }, names)).toBe("Deleted content");
// heartbeat.test.ts
it("stores nowPlaying and lowSpace");                       // columns set, nowPlayingAt not null
it("still accepts a heartbeat with no body");               // 200, columns unchanged
it("ignores a malformed body but records the heartbeat");   // 200, lastSeenAt bumped, nowPlaying unchanged
```

- [ ] **Step 2:** Run the two files, see them fail.
- [ ] **Step 3:** Implement. Names are looked up on the Screens page through `ctx.db`, never taken from the device. Add a "Now playing" column: the label when `status === "ONLINE"`, `Last reported: <label>` otherwise, `Not reported` when null, plus `Low storage` on a second line when `lowSpace`.
- [ ] **Step 4:** Apply the migration, run the two files and `src/app/(app)/screens/`. All pass.
- [ ] **Step 5: Commit** `feat: show what each screen last reported playing`

### Task 4: Canvas proof of play

**Files:**
- Modify: `src/lib/analytics/proof-of-play.ts`, `src/components/app/analytics/proof-of-play-table.tsx`, `src/app/(app)/analytics/page.tsx`
- Test: `src/lib/analytics/reports.test.ts`

**Interfaces:**
- Consumes: `PlaybackEvent.canvasId` (Task 2)
- Produces: `getCanvasProofOfPlay(orgId: string, range: AnalyticsRange): Promise<ProofRow[]>`; `ProofOfPlayTable` `kind` gains `"canvas"`.

- [ ] **Step 1:** Failing test "canvas proof of play counts airings per canvas": two canvas events for one canvas and one playlist event give one row with `airings: 2`, `screensReached: 1`.
- [ ] **Step 2:** Run `npx vitest run src/lib/analytics/reports.test.ts`, see it fail.
- [ ] **Step 3:** Reuse the private `proofOfPlay` with `e."canvasId"`; render a "Canvases" table after the schedule table and count its rows in the page's empty-state condition.
- [ ] **Step 4:** Run `npx vitest run src/lib/analytics/`. All pass.
- [ ] **Step 5: Commit** `feat: canvas proof of play report`

### Task 5: Shared canvas renderer

**Files:**
- Create: `src/components/player/canvas-player.tsx`, `src/components/player/canvas-player.test.tsx`
- Modify: `src/components/app/canvas/canvas-preview-dialog.tsx`

**Interfaces:**
- Consumes: `CanvasManifest` (Task 1)
- Produces:

```ts
export function CanvasPlayer(props: {
  manifest: CanvasManifest;
  width: number; height: number;   // box to fit into
  playing?: boolean;               // default true
  online?: boolean;                // default true
  restartNonce?: number;
  onShown?: (frame: CanvasManifestFrame, startedAt: Date, seconds: number) => void;
}): React.JSX.Element
```

Styling is inline styles only, so it renders without Tailwind. Imports: React, `date-fns`, types from `canvas-manifest`. It draws at the canvas's native size and applies `transform: scale(min(width/manifest.width, height/manifest.height))`, centred on black. Font sizes in canvas pixels: text `max(16, round(min(panel.height/6, panel.width/16)))`, clock `max(16, round(min(panel.height/3, panel.width/12)))`. Image `object-fit`: `cover`, `contain`, `fill`, `none` map to themselves, `stretch` to `fill`, anything else to `contain`.

- [ ] **Step 1: Failing tests** (fake timers)

```ts
it("maps every stored image mode to its object-fit");     // cover->cover, fill->fill, none->none, fit->contain
it("scales the whole canvas to fit the box");             // 1920x1080 into 960x960 -> "scale(0.5)"
it("sizes text from the panel, not the window");          // panel 960x300 -> fontSize "50px"
it("advances each panel on its own duration");            // 5s and 8s panels, checked at 5000 and 8000 ms
it("calls onShown after each dwell, including a single-frame panel"); // 10s single frame, 20000ms -> 2 calls, seconds 10
it("skips a frame whose media fails to load");            // fireEvent.error(img) shows the next frame
it("drops web frames when offline");                      // online={false}: no iframe
it("shows nothing for a panel left with no playable frame");
```

- [ ] **Step 2:** Run the file, see it fail.
- [ ] **Step 3:** Implement, moving the per-panel self-rearming timers and `ClockView` out of the dialog. Video is `muted playsInline autoPlay loop`; iframe keeps `sandbox="allow-scripts allow-same-origin"` and `referrerPolicy="no-referrer"`.
- [ ] **Step 4:** Make the dialog render `CanvasPlayer` (keep pause, restart, watermark, header note). Run `npx vitest run src/components/`. All pass.
- [ ] **Step 5: Commit** `refactor: share the canvas renderer and fix image fit modes`

### Task 6: Agent storage and record queue

**Files:**
- Create: `player/shared/protocol.ts`, `player/agent/store.ts`, `player/agent/queue.ts`, `player/agent/store.test.ts`, `player/agent/queue.test.ts`

**Interfaces:**
- Produces:

```ts
// shared/protocol.ts  (imports types only from src/lib/player)
export type PlayableContent =
  | { kind: "playlist"; items: ManifestItem[] }
  | { kind: "canvas"; canvas: CanvasManifest }
  | { kind: "idle" };
export type PlayerState =
  | { status: "unpaired"; serverUrl: string }
  | { status: "ready"; online: boolean; contentKey: string; content: PlayableContent };
export type AiredReport = { contentKey: string; mediaAssetId: string | null; startedAt: string; durationSeconds: number };
export type AiredEvent = PlaybackEventInput; // from src/lib/validation/analytics

// agent/store.ts
export function createStore(dir: string): {
  readJson<T>(name: string): Promise<T | null>;
  writeJson(name: string, value: unknown): Promise<void>;
  remove(name: string): Promise<void>;
};
// agent/queue.ts
export function createQueue(dir: string, opts?: { segmentSize?: number }): {   // default 500
  add(event: AiredEvent): Promise<void>;
  flush(send: (batch: AiredEvent[]) => Promise<"sent" | "retry" | "drop">, now: Date): Promise<void>;
  clear(): Promise<void>;
};
```

- [ ] **Step 1: Failing tests** (real temp directories)

```ts
// store
it("returns null for a missing or corrupt file");
it("keeps the previous value when a write is interrupted");  // leftover *.tmp with garbage, read returns old value
// queue
it("sends in order in batches of segmentSize and deletes what was sent");
it("keeps events on retry and sends them next time");
it("drops a rejected batch and still sends the following ones");
it("discards events older than 30 days without sending them");
it("skips a torn last line");                                // append '{"id":' to a segment
it("keeps events added while a flush is running");
it("survives a restart");                                    // new createQueue on the same dir
```

- [ ] **Step 2:** Run `npx vitest run player/`, see them fail.
- [ ] **Step 3:** `writeJson` writes a temp file, fsyncs, renames. The queue is JSON-lines segment files; `add` appends one line; `flush` seals the open segment, sends oldest first and stops at the first `retry`.
- [ ] **Step 4:** Run `npx vitest run player/`. All pass.
- [ ] **Step 5: Commit** `feat: player storage and play record queue`

### Task 7: Media cache

**Files:**
- Create: `player/agent/media.ts`, `player/agent/media.test.ts`

**Interfaces:**
- Produces:

```ts
export function createMediaCache(dir: string, deps: {
  fetch: typeof fetch;
  freeBytes: () => Promise<number>;
  reserveBytes?: number;            // default 200 * 1024 * 1024
}): {
  ensure(assets: { id: string; url: string }[]): Promise<{
    saved: Set<string>;             // complete on disk
    unavailable: Set<string>;       // server answered 4xx
    pending: Set<string>;           // network error, 5xx or short body: try again
    lowSpace: boolean;              // ids in none of the sets did not fit
  }>;
  prune(keep: Set<string>): Promise<void>;
  open(id: string): Promise<{ path: string; size: number; contentType: string } | null>;
};
```

- [ ] **Step 1: Failing tests** (fake `fetch`)

```ts
it("downloads once and reuses the file when the signed url changes");  // fetch called 1 time
it("never exposes a short body");        // content-length 100, 40 bytes: id in pending, open(id) === null
it("marks 404 and 403 as unavailable");
it("marks a network error and a 500 as pending");
it("reports low space and leaves no partial file");
it("prune deletes unreferenced and leftover partial files");
it("rejects ids that are not plain cuid characters");                  // "../x" throws
```

- [ ] **Step 2:** Run the file, see it fail.
- [ ] **Step 3:** Stream to `<id>.part`, compare with `content-length`, rename; keep the content type in `<id>.json`. Check free space against `content-length` plus the reserve before writing. Use `fs.statfs` for the real `freeBytes` (supplied by Task 9).
- [ ] **Step 4:** Run the file. All pass.
- [ ] **Step 5: Commit** `feat: player media cache`

### Task 8: Agent core

**Files:**
- Create: `player/agent/server-client.ts`, `player/agent/agent.ts`, `player/agent/server-client.test.ts`, `player/agent/agent.test.ts`

**Interfaces:**
- Consumes: Tasks 6 and 7; `POST /api/player/pair` `{ pairingCode }` returns `{ deviceToken, screenId, pollIntervalSeconds }`; `GET /api/player/sync`; `POST /api/player/heartbeat` (Task 3); `POST /api/player/events` `{ events }`.
- Produces:

```ts
export type HeartbeatBody = z.infer<typeof heartbeatSchema>;   // Task 3, type import only
export type SyncResponse = {                                   // add to shared/protocol.ts
  screenId: string;
  pollIntervalSeconds: number;
  source: "campaign" | "schedule" | "canvas" | "playlist" | "none";
  campaign: { id: string } | null;
  schedule: { id: string } | null;
  playlist: { id: string; items: ManifestItem[] } | null;
  canvas: CanvasManifest | null;
};
export type ServerResult<T> =
  | { kind: "ok"; data: T } | { kind: "unpaired" } | { kind: "rejected"; status: number } | { kind: "unreachable" };
export function createServerClient(serverUrl: string, fetchImpl: typeof fetch): {
  pair(code: string): Promise<ServerResult<{ deviceToken: string; screenId: string; pollIntervalSeconds: number }>>;
  sync(token: string): Promise<ServerResult<SyncResponse>>;
  heartbeat(token: string, body: HeartbeatBody): Promise<ServerResult<unknown>>;
  events(token: string, batch: AiredEvent[]): Promise<ServerResult<unknown>>;
};
export function createAgent(deps: { store; queue; media; fetch: typeof fetch; now: () => Date }): {
  load(): Promise<void>;
  syncOnce(): Promise<void>;        // single flight
  heartbeatOnce(): Promise<void>;   // single flight, then flushes the queue
  state(): PlayerState;
  pollSeconds(): number;            // 60 until paired
  pair(serverUrl: string, code: string): Promise<{ ok: true } | { error: string }>;
  aired(report: AiredReport): Promise<void>;
};
```

Result rules: `ok` needs a 2xx JSON body of the expected shape; `unpaired` needs 401 with `type: "unauthorized"`; `rejected` is a JSON 400, 404, 413 or 422; everything else, including HTML, is `unreachable`. Requests time out after 30 seconds.

`contentKey` is a hash of the playable content with every signed URL removed (URLs that sit beside a `mediaAssetId`); web URLs stay in. Media URLs in `state()` are `/media/<id>` when saved, otherwise the latest server URL; unavailable items are left out. New content becomes active only when `pending` is empty.

- [ ] **Step 1: Failing tests** (fake server as a fake `fetch`)

```ts
it("treats an HTML 200 and an HTML 401 as unreachable");
it("unpairs only on a 401 unauthorized problem");        // state "unpaired", media pruned, queue cleared, serverUrl kept
it("keeps playing and reports offline when unreachable");
it("loads the last content at start with no network");
it("does not switch until every file is downloaded");
it("ignores a changed signature and keeps the same contentKey");
it("switches to the newest content when it changes during a download");
it("keeps sending heartbeats while a download is running");
it("plays from server links and sends lowSpace when the card is full");
it("shows idle for source none");
it("stamps events with screen, source and content ids");  // campaign: source, campaignId, playlistId
it("attributes a late report to the content that played it");
it("returns a plain message for a wrong code and an unreachable server");
```

Messages: `That pairing code was not recognized.`, `The server could not be reached. Check the address and the network.`

- [ ] **Step 2:** Run the two files, see them fail.
- [ ] **Step 3:** Implement. Persist `settings.json` (serverUrl), `device.json` and `content.json` through the store. Event ids are `crypto.randomUUID()`. Keep the previous content's ids for late reports. Prune media only after switching.
- [ ] **Step 4:** Run `npx vitest run player/`. All pass.
- [ ] **Step 5: Commit** `feat: player agent sync, pairing and reporting`

### Task 9: Local server and entry point

**Files:**
- Create: `player/agent/local-server.ts`, `player/agent/main.ts`, `player/agent/local-server.test.ts`

**Interfaces:**
- Consumes: `createAgent`, `createMediaCache`
- Produces: `createLocalServer(agent, media, pageDir: string): http.Server`
  - `GET /state` returns `PlayerState`
  - `POST /pair` `{ serverUrl, pairingCode }` returns 200 `{ ok: true }` or 400 `{ error }`; 409 when already paired
  - `POST /aired` `AiredReport` returns 204
  - `GET /media/:id` with `Range` support
  - anything else: static files from `pageDir`
- `main.ts` env: `LYNESIGN_PLAYER_DATA` (default `/var/lib/lynesign-player`), `LYNESIGN_PLAYER_PORT` (default `8123`), `LYNESIGN_PLAYER_PAGE` (default `./page` beside the bundle). Binds `127.0.0.1`.

- [ ] **Step 1: Failing tests** (listen on port 0)

```ts
it("serves a byte range with 206 and the stored content type");
it("answers 404 for unknown media and for path traversal");
it("refuses a request whose Host is not localhost or 127.0.0.1");   // 403
it("refuses a POST without the x-lynesign-player header");          // 403
it("refuses pairing when already paired");                          // 409
it("never includes the device token in any response");
```

- [ ] **Step 2:** Run the file, see it fail.
- [ ] **Step 3:** Use `node:http`, no CORS headers. `main.ts` loads the agent, listens, and runs `syncOnce` and `heartbeatOnce` on separate timers that reschedule from `pollSeconds()`.
- [ ] **Step 4:** Run `npx vitest run player/`. All pass.
- [ ] **Step 5: Commit** `feat: player local server`

### Task 10: Player page

**Files:**
- Create: `player/page/index.html`, `player/page/main.tsx`, `player/page/app.tsx`, `player/page/pair-form.tsx`, `player/page/playlist-player.tsx`, `player/page/app.test.tsx`, `player/page/playlist-player.test.tsx`

**Interfaces:**
- Consumes: `CanvasPlayer` (Task 5), protocol types (Task 6), local routes (Task 9)
- Produces: `App()`; `PlaylistPlayer({ items, online, onShown(item: ManifestItem, startedAt: Date, seconds: number) })`

- [ ] **Step 1: Failing tests**

```ts
// playlist-player
it("shows each item for its duration and loops");
it("plays a zero-duration video to its end");
it("reports each finished item, including a single item that repeats");
it("skips an item that fails to load");
it("skips web items when offline");
it("shows the idle screen when nothing is playable");
// app
it("shows the pairing form when unpaired and shows the server's error");
it("does not restart playback while contentKey is unchanged");
it("keeps playing when the agent stops answering");
it("reports media airings and not text, clock or web frames");
```

- [ ] **Step 2:** Run the two files, see them fail.
- [ ] **Step 3:** `App` polls `/state` every 2 seconds, keys the player by `contentKey`, posts `AiredReport` with the `x-lynesign-player: 1` header. Full viewport, black background, `cursor: none` except on the pairing form. The idle screen shows the word `LyneSign`, dimmed, centred. The pairing form has fields `Server address` and `Pairing code`, button `Pair`. Inline styles only.
- [ ] **Step 4:** Run `npx vitest run player/`. All pass.
- [ ] **Step 5: Commit** `feat: player page`

### Task 11: Build, install and end-to-end proof

**Files:**
- Create: `player/vite.config.ts`, `player/build.mjs`, `player/install.sh`, `player/README.md`, `src/test/e2e/player.spec.ts`
- Modify: `package.json`, `.gitignore`, `eslint.config.mjs`, `docs/architecture.md`

**Interfaces:**
- Produces: `npm run player:build` writes `player/dist/` containing `agent.mjs`, `page/`, `install.sh`. `pretest:e2e` also runs it.

- [ ] **Step 1: Failing e2e test** "a player pairs, plays through an outage and reports back". The spec starts a small forwarding proxy to the app, runs `node player/dist/agent.mjs` with a temp data directory, and opens its page. In order: pair with a seeded screen's code using the proxy address; the seeded image is visible; cut the proxy; restart the agent; reload; the image is still visible and its `src` starts `/media/`; restore the proxy; within 30 seconds a `PlaybackEvent` row exists for that screen with the right `mediaAssetId` and the screen's `nowPlaying.source` is `"playlist"`; clear `deviceTokenHash`; the pairing form returns. Seed `pollIntervalSeconds: 2`.
- [ ] **Step 2:** Run `npm run test:e2e -- player.spec.ts`, see it fail (no build script).
- [ ] **Step 3:** `vite.config.ts` needs `css: { postcss: { plugins: [] } }` and the `@` alias. `build.mjs` runs the Vite build, bundles `main.ts` with esbuild (`platform: "node"`, `target: "node18"`, ESM) and copies `install.sh`. Ignore `player/dist` in git and eslint.
- [ ] **Step 4:** Write `install.sh` (idempotent, run with `sudo`): apt install `nodejs chromium`; copy to `/opt/lynesign-player`; data in `/var/lib/lynesign-player` (never deleted); systemd unit with `Restart=always`; desktop autostart for Chromium `--kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-infobars http://127.0.0.1:8123`; disable screen blanking. Verify with `bash -n player/install.sh`.
- [ ] **Step 5:** Run `npm run test:e2e`. All specs pass, including the new one.
- [ ] **Step 6:** Write `player/README.md`: recommended hardware (Pi 5 with clock battery), build, copy to the Pi, install, pair, update, and how to test against a computer on the local network (start the server with `STORAGE_ENDPOINT=http://<computer-ip>:9000` so the Pi can fetch media; allow ports 3000 and 9000 through the firewall). Update the player section of `docs/architecture.md`.
- [ ] **Step 7: Commit** `feat: build, install and end-to-end test for the player`

## Not proven by this plan

The increment is done only after a manual run on a real Pi and TV: pair, play a playlist and a canvas, pull the network cable, pull the power, reconnect, and confirm the Screens page and Analytics catch up.
