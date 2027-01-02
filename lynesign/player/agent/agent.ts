// The player's brain: pairs with the server, checks in, downloads new content
// and switches to it, and reports what was shown.
//
// Checking in, downloading, reporting and flushing run side by side, so a slow
// download or a long backlog never makes the screen look offline. Everything
// that belongs to one pairing hangs off one Session object. After every wait,
// code compares its session with the current one and stops when they differ, so
// work that outlives an unpair cannot touch what comes after it.

import { randomUUID } from "node:crypto";

import type { BreakPlan } from "../../src/lib/breaks/types";
import { isOpen, parseHours, type ScreenHours } from "../../src/lib/hours/week";
import type { NetworkPlan } from "../../src/lib/network/types";
import type { TriviaPlan } from "../../src/lib/trivia/types";
import { zonedNow } from "../../src/lib/player/schedule";
import { viewOf } from "../../src/lib/weather/view";
import type {
  AiredEvent,
  AiredReport,
  PlayableContent,
  PlayerBreaks,
  PlayerState,
  Power,
  Showing,
} from "../shared/protocol";
import { contentOf, mapFiles, type Content } from "./content";
import type { createMediaCache } from "./media";
import type { createQueue, QueuedEvent, SendOutcome } from "./queue";
import {
  createServerClient,
  isBreakPlan,
  isNetworkPlan,
  isPairResponse,
  isSyncResponse,
  isTriviaPlan,
  type HeartbeatBody,
  type PairResponse,
  type ServerResult,
  TOO_MANY_TRIES,
} from "./server-client";
import type { createStore } from "./store";

const UNPAIRED_POLL_SECONDS = 60;
/** A longer wait than this would leave a screen unchecked, and can overflow the timer. */
const MAX_POLL_SECONDS = 3600;
/** How soon a check-in is repeated after one fails, to learn whether the server is gone. */
const RETRY_SECONDS = 5;
/** A page silent for longer than this is not known to show anything. */
const SHOWING_SILENCE_MS = 15_000;
/** A page silent for longer than this has crashed or hung. */
const ALIVE_SILENCE_MS = 60_000;
/**
 * How long the page must have run without such a silence to count as working:
 * longer than one that dies on its first content lasts.
 */
const PROVEN_MS = 2 * 60_000;
const MAX_DURATION_SECONDS = 86_400;
const NOT_RECOGNIZED = "That pairing code was not recognized.";
const NOT_REACHED = "The server could not be reached. Check the address and the network.";
/** What pair() answers when there is a pairing, or one under way. */
export const ALREADY_PAIRED = "This player is already paired.";

/** What fleet.ts turns into the state the page is given. */
export type AgentState =
  | { status: "unpaired"; serverUrl: string }
  | Extract<PlayerState, { status: "ready" }>;

type Session = {
  client: ReturnType<typeof createServerClient>;
  token: string;
  screenId: string;
  pollSeconds: number;
  online: boolean;
  /** What the log last said about the connection. Null before it has said anything. */
  announced: boolean | null;
  /** Check-ins started, and how many there were when one first failed. Null after a good one. */
  checkIns: number;
  failedAt: number | null;
  lowSpace: boolean;
  /** On screen now. */
  active: Content;
  /** On screen before that. Its last reports can arrive after the switch. */
  previous: Content | null;
  /** The server's latest answer. Becomes active once its files are here. */
  newest: Content;
  /** How many syncs were started, and which of them brought the newest answer. */
  syncsStarted: number;
  newestSync: number;
  /** Files of the newest content the store refused, with syncsStarted at the first request. */
  refused: Map<string, number>;
  /** Files of the active content on the card, and those known to be missing. */
  saved: Set<string>;
  unavailable: Set<string>;
  /** Identifies what content.json holds, and names its files. */
  stored: string;
  storedFiles: string[];
  /**
   * The breaks of the latest sync, and the last ones before it, whose card can
   * still be on screen. Only from a sync of this run: after a restart there is
   * no telling how old saved weather is.
   */
  breaks: BreakPlan | null;
  lastBreaks: BreakPlan | null;
  /**
   * The questions of the latest sync, asked for as long as the server is away,
   * and those before them, whose card can still be on screen. Not kept on the
   * card: without the server's time there is no telling whose sponsor is past.
   */
  trivia: TriviaPlan | null;
  lastTrivia: TriviaPlan | null;
  /**
   * The network campaigns of the latest sync. Kept as the breaks are: without
   * the server's time there is no telling whether an ad's last day is past.
   */
  network: NetworkPlan | null;
  /**
   * Every campaign a sync of this run has had. An ad can be on screen for a
   * minute, through any number of check-ins that no longer name it.
   */
  adIds: Set<string>;
  /**
   * The working hours of the latest sync. Not kept on the card: they are no use
   * until the server has told the time again.
   */
  hours: ScreenHours | null;
  /** Sponsor logos and ad files on the card. */
  asides: Set<string>;
  fetchingAsides: boolean;
  syncing: Promise<void> | null;
  beating: Promise<void> | null;
  updating: boolean;
  /** A new token is being saved, so a refusal of this one means nothing. */
  replaced: boolean;
};

type Download = {
  saved: Set<string>;
  unavailable: Set<string>;
  pending: boolean;
  lowSpace: boolean;
};

export function createAgent(deps: {
  store: ReturnType<typeof createStore>;
  queue: ReturnType<typeof createQueue>;
  media: ReturnType<typeof createMediaCache>;
  fetch: typeof fetch;
  now: () => Date;
  /** Milliseconds on a clock that never jumps, unlike the wall clock of a Pi 4. */
  uptime: () => number;
}) {
  const { store, queue, media } = deps;

  let serverUrl = "";
  let session: Session | null = null;
  let pairing = false;
  let flushing = false;
  let erased: Promise<void> = Promise.resolve();
  // The start counts as a poll, so that a page is not called dead before it could ask again.
  let page: { showing: Showing; polledAt: number } = { showing: "idle", polledAt: deps.uptime() };
  /** When the page's unbroken run of polls began, or null before one has. */
  let pageSince: number | null = null;

  // A Pi 4 has no clock battery, so its own clock can be far behind until the
  // network sets it. A record is therefore timed when it is sent: the server's
  // time, less how long ago on the monotonic clock it went on screen. That clock
  // starts again with the program, so only records of this run can be placed.
  const run = randomUUID();
  let serverClock: { time: number; at: number } | null = null;

  function restamp({ clock, ...event }: QueuedEvent): AiredEvent {
    if (clock?.run !== run || serverClock === null) return event;
    const airedAt = serverClock.time - (serverClock.at - clock.at);
    return { ...event, airedAt: new Date(airedAt).toISOString() };
  }

  function openSession(device: PairResponse, active: Content, online: boolean): Session {
    return {
      client: createServerClient(serverUrl, deps.fetch),
      token: device.deviceToken,
      screenId: device.screenId,
      pollSeconds: device.pollIntervalSeconds,
      online,
      announced: online ? true : null,
      checkIns: 0,
      failedAt: null,
      lowSpace: false,
      active,
      previous: null,
      newest: active,
      syncsStarted: 0,
      newestSync: 0,
      refused: new Map(),
      saved: new Set(),
      unavailable: new Set(),
      stored: "",
      storedFiles: [],
      breaks: null,
      lastBreaks: null,
      trivia: null,
      lastTrivia: null,
      network: null,
      adIds: new Set(),
      hours: null,
      asides: new Set(),
      fetchingAsides: false,
      syncing: null,
      beating: null,
      updating: false,
      replaced: false,
    };
  }

  /** Erases all that belongs to a pairing. The server address stays. */
  async function erase(): Promise<void> {
    // Waits for a download in progress, so nothing may wait for it. It is ahead
    // of every download of a later pairing.
    void attempt("Deleting the media files", () => media.prune(new Set()));
    await attempt("Deleting the pairing", () => store.remove("device.json"));
    await attempt("Deleting the content", () => store.remove("content.json"));
    await attempt("Deleting the play records", () => queue.clear());
  }

  /** Unpairs when the server no longer knows the device. */
  async function observe(s: Session, result: ServerResult<unknown>): Promise<void> {
    if (session !== s || s.replaced || result.kind !== "unpaired") return;
    await unpair();
  }

  async function unpair(): Promise<void> {
    session = null;
    erased = erase();
    await erased;
  }

  async function savePairing(address: string, device: PairResponse): Promise<void> {
    await store.writeJson("settings.json", { serverUrl: address });
    await store.writeJson("device.json", device);
    serverUrl = address;
  }

  function setOnline(s: Session, online: boolean): void {
    s.online = online;
    if (s.announced === online) return;
    s.announced = online;
    if (online) console.log("The server is reached. The player is online.");
    else console.error("The server cannot be reached. The player is offline.");
  }

  /**
   * Sends a sync or a heartbeat and takes in what the answer says about the
   * connection and the pairing. Going offline takes two failures one after the
   * other: a request that was already under way when the first one failed does
   * not count as the second.
   */
  async function checkIn<T>(
    s: Session,
    request: () => Promise<ServerResult<T>>,
  ): Promise<ServerResult<T>> {
    const number = ++s.checkIns;
    const result = await request();
    if (session !== s) return result;
    if (result.kind === "ok" && result.serverTime !== undefined) {
      serverClock = { time: result.serverTime, at: deps.uptime() };
    }
    if (result.kind !== "unreachable") {
      s.failedAt = null;
      setOnline(s, true);
    } else if (s.failedAt === null) {
      s.failedAt = s.checkIns;
    } else if (number > s.failedAt) {
      setOnline(s, false);
    }
    await observe(s, result);
    return result;
  }

  async function sync(s: Session): Promise<void> {
    const started = ++s.syncsStarted;
    const result = await checkIn(s, () => s.client.sync(s.token));
    if (session !== s || result.kind !== "ok") return;

    s.pollSeconds = result.data.pollIntervalSeconds;
    s.hours = parseHours(result.data.hours);
    const content = contentOf(result.data);
    if (content.key !== s.newest.key) s.refused = new Map();
    s.newest = content;
    s.newestSync = started;
    // Same playback, but its links and its source can be new.
    if (s.newest.key === s.active.key) s.active = s.newest;
    // Before the update, whose clearing of the card must spare these files.
    if (s.breaks) s.lastBreaks = s.breaks;
    s.breaks = isBreakPlan(result.data.breaks) ? result.data.breaks : null;
    if (s.trivia) s.lastTrivia = s.trivia;
    s.trivia = isTriviaPlan(result.data.trivia) ? result.data.trivia : null;
    s.network = isNetworkPlan(result.data.network) ? result.data.network : null;
    for (const ad of s.network?.ads ?? []) s.adIds.add(ad.id);
    // A file the plans have dropped is about to be deleted from the card.
    const wanted = new Set(asideIds(s));
    for (const id of s.asides) if (!wanted.has(id)) s.asides.delete(id);
    void fetchAsides(s);
    void update(s);
  }

  /**
   * Brings the sponsors' banners and the ads to the card, the banners first.
   * The content does not wait for them. The next sync tries again for one that
   * fails.
   */
  async function fetchAsides(s: Session): Promise<void> {
    if (s.fetchingAsides) return;
    s.fetchingAsides = true;
    await attempt("Downloading the sponsor banners and ads", async () => {
      // The weather and the trivia name the same banners.
      const files = new Map(
        [
          ...sponsorsOf(s).map((sponsor) => sponsor.logo),
          ...(s.network?.ads ?? []).map((ad) => ad.media),
        ].map((file) => [file.mediaId, file]),
      );
      for (const { mediaId, url } of files.values()) {
        const { saved } = await media.ensureAside([{ id: mediaId, url }]);
        if (session !== s) return;
        if (saved.has(mediaId)) s.asides.add(mediaId);
        else s.asides.delete(mediaId);
      }
    });
    s.fetchingAsides = false;
  }

  /** The server's time now, or null when it has not told it in this run. */
  function serverNow(): Date | null {
    return serverClock && new Date(serverClock.time + (deps.uptime() - serverClock.at));
  }

  /** Never `sleep` without the server's time: the Pi's own clock can be anything. */
  function powerOf(s: Session | null): Power {
    const now = serverNow();
    if (!s?.hours || !now) return "on";
    return isOpen(s.hours.week, s.hours.timeZone, now) ? "wake" : "sleep";
  }

  /** The ads that may be shown today, where the screen is. */
  function adsNow({ network, asides }: Session, now: Date): PlayerBreaks["ads"] {
    if (!network) return [];
    const today = zonedNow(now, network.timeZone).date;
    return network.ads
      .filter((ad) => today <= ad.lastDay && asides.has(ad.media.mediaId))
      .map(({ id, kind, everySeconds, media }) => ({
        id,
        kind,
        everySeconds,
        url: `/media/${media.mediaId}`,
      }));
  }

  /**
   * The sponsors of a question or puzzle whose last day is not past, where the
   * screen is.
   */
  function triviaSponsors({ trivia }: Session, now: Date) {
    if (!trivia) return [];
    const today = zonedNow(now, trivia.timeZone).date;
    return trivia.sponsors.filter((sponsor) => today <= sponsor.lastDay);
  }

  /** The breaks as they are to be shown now, beside what is on screen. */
  function breaksNow(s: Session, content: PlayableContent): PlayerBreaks | null {
    // Without the server's time there is no telling how old the weather is, or
    // whether an ad's last day is past.
    const now = serverNow();
    if (!now || content.kind === "canvas") return null;
    const weather = s.breaks ? viewOf(s.breaks.card, now) : null;
    const trivia = s.trivia?.questions ?? [];
    const spot = s.trivia?.spot === true;
    const ads = adsNow(s, now);
    // The server times all of them by the same settings.
    const timing = s.breaks ?? s.trivia ?? s.network;
    if (!timing || (!weather && trivia.length === 0 && !spot && ads.length === 0)) return null;
    // Both plans name the same sponsors. Those of the trivia are held to their
    // last day, which outlasts the weather.
    const sponsors = weather ? (s.breaks?.sponsors ?? []) : triviaSponsors(s, now);
    return {
      everySeconds: timing.everySeconds,
      seconds: timing.seconds,
      weather,
      trivia,
      spot,
      sponsors: sponsors
        .filter(({ logo }) => s.asides.has(logo.mediaId))
        // A plan saved before there were videos says nothing of it.
        .map(({ id, logo, video }) => ({
          id,
          logoUrl: `/media/${logo.mediaId}`,
          video: video === true,
        })),
      ads,
    };
  }

  /** Brings the screen to the newest content. One at a time per session. */
  async function update(s: Session): Promise<void> {
    if (s.updating) return;
    s.updating = true;
    try {
      while (session === s) {
        const { key } = s.newest;
        const files = await download(s, key);
        if (files === null) continue;

        s.lowSpace = files.lowSpace;
        if (s.active.key !== key) {
          // The next sync tries again.
          if (files.pending) return;
          s.previous = s.active;
          s.active = s.newest;
        }
        s.saved = files.saved;
        s.unavailable = files.unavailable;

        const written = await attempt("Saving the content", async () => {
          await save(s);
          return true;
        });
        if (session !== s) return;
        // Kept: what is on screen and what a restart would show. They differ
        // when the card refused the write, which this pruning may well cure.
        const kept = [...s.active.files.keys(), ...s.storedFiles, ...asideIds(s)];
        await media.prune(new Set(kept));
        // The next sync tries the write again.
        if (!written) return;
        // A sync during the last steps can have brought new content or a new source.
        if (s.newest.key === key && s.stored === identityOf(s.active)) return;
      }
    } catch (err) {
      logFault("Updating the content", err);
    } finally {
      s.updating = false;
    }
  }

  /**
   * Downloads the files of the newest content, or returns null as soon as that
   * is no longer the content with this key. Files are requested one by one, so
   * each uses the latest link and a change is noticed between two files.
   *
   * A refusal alone proves nothing: during an outage a portal refuses every
   * file, and links expire. A file is missing only when a sync that began after
   * a refused request brought a link and that is refused too. Until then it is
   * pending.
   */
  async function download(s: Session, key: string): Promise<Download | null> {
    const saved = new Set<string>();
    const unavailable = new Set<string>();
    const pending = new Set<string>();
    let lowSpace = false;

    let ids = [...s.newest.files.keys()];
    while (ids.length > 0) {
      for (const id of ids) {
        const url = s.newest.files.get(id)!; // the same key has the same ids
        const { newestSync, syncsStarted } = s;
        const result = await media.ensure([{ id, url }]);
        if (session !== s || s.newest.key !== key) return null;

        pending.delete(id);
        if (result.unavailable.has(id)) {
          const firstRefused = s.refused.get(id) ?? syncsStarted;
          s.refused.set(id, firstRefused);
          (newestSync > firstRefused ? unavailable : pending).add(id);
          continue;
        }
        s.refused.delete(id);
        if (result.saved.has(id)) saved.add(id);
        else if (result.pending.has(id)) pending.add(id);
        else lowSpace = s.lowSpace = true;
      }
      // A sync during the download can already have brought the link that settles
      // it. A second refusal is final, so this ends.
      ids = [...pending].filter((id) => s.newestSync > (s.refused.get(id) ?? Infinity));
    }
    return { saved, unavailable, pending: pending.size > 0, lowSpace };
  }

  /** Keeps the active content for the next start. New links alone are not worth a write. */
  async function save(s: Session): Promise<void> {
    const { active } = s;
    if (s.stored === identityOf(active)) return;
    await store.writeJson("content.json", active.response);
    s.stored = identityOf(active);
    s.storedFiles = [...active.files.keys()];
  }

  /** What the screen can show, with a local link for every file on the card. */
  function visible(s: Session) {
    return mapFiles(s.active.playable, (id, url) => {
      if (s.saved.has(id)) return `/media/${id}`;
      return s.unavailable.has(id) ? null : url;
    });
  }

  async function heartbeat(s: Session): Promise<void> {
    // The server keeps the stored value of a field that is left out, so both are
    // always sent.
    // What the page has on screen, not what it was last given.
    const onScreen =
      powerOf(s) !== "sleep" &&
      page.showing === "content" &&
      deps.uptime() - page.polledAt <= SHOWING_SILENCE_MS &&
      visible(s).kind !== "idle";
    const body: HeartbeatBody = {
      lowSpace: s.lowSpace,
      nowPlaying: onScreen ? s.active.origin : { source: "none" },
      asleep: powerOf(s) === "sleep",
    };
    const result = await checkIn(s, () => s.client.heartbeat(s.token, body));
    if (session === s && result.kind === "ok") void flush(s);
  }

  /** Sends the queued records. A second flush would send the same ones again. */
  async function flush(s: Session): Promise<void> {
    if (flushing) return;
    flushing = true;
    await attempt("Sending the play records", () =>
      queue.flush(async (batch): Promise<SendOutcome> => {
        if (session !== s) return "retry";
        const result = await s.client.events(s.token, batch);
        // A failed batch says nothing about being online: the check-ins do that.
        await observe(s, result);
        if (result.kind === "ok") return "sent";
        // A 404 comes from a wrong or half deployed server, not from the records.
        if (result.kind !== "rejected" || result.status === 404) return "retry";
        console.error(
          `The server rejected a batch with status ${result.status}. It was dropped, ` +
            `with ${batch.length} play record${batch.length === 1 ? "" : "s"}.`,
        );
        return "drop";
      }, deps.now(), restamp),
    );
    flushing = false;
  }

  /** The ids of the files on the card. One that cannot be read is not there. */
  async function savedFiles(content: Content): Promise<Set<string>> {
    const saved = new Set<string>();
    for (const id of content.files.keys()) {
      if (await attempt("Reading a media file", () => media.open(id))) saved.add(id);
    }
    return saved;
  }

  return {
    /** Restores the pairing and the last content. Call once, before the rest. */
    async load(): Promise<void> {
      const settings = await store.readJson<{ serverUrl?: unknown }>("settings.json");
      if (typeof settings?.serverUrl === "string") serverUrl = settings.serverUrl;

      const device = await store.readJson<unknown>("device.json");
      if (serverUrl === "" || !isPairResponse(device)) {
        // Finishes an unpair that a power cut interrupted.
        erased = erase();
        await erased;
        return;
      }

      const last = await attempt("Reading the content", () =>
        store.readJson<unknown>("content.json"),
      );
      const active = contentOf(isSyncResponse(last) ? last : null);
      const restored = openSession(device, active, false);
      restored.saved = await savedFiles(active);
      if (active.response !== null) {
        restored.stored = identityOf(active);
        restored.storedFiles = [...active.files.keys()];
      }
      session = restored;
    },

    /**
     * Checks in. Resolves once the server has answered: new files download in
     * the background and state() changes when they are complete.
     */
    async syncOnce(): Promise<void> {
      const s = session;
      if (s === null) return;
      s.syncing ??= sync(s).finally(() => (s.syncing = null));
      await s.syncing;
    },

    /** Reports what is playing, then starts sending records without waiting. */
    async heartbeatOnce(): Promise<void> {
      const s = session;
      if (s === null) return;
      s.beating ??= heartbeat(s).finally(() => (s.beating = null));
      await s.beating;
    },

    /** What the screen is to show, as far as the pairing goes. */
    state(): AgentState {
      if (session === null) return { status: "unpaired", serverUrl };
      const content = visible(session);
      const asleep = powerOf(session) === "sleep";
      return {
        status: "ready",
        online: session.online,
        contentKey: session.active.key,
        content,
        breaks: asleep ? null : breaksNow(session, content),
        ...(asleep && { asleep: true as const }),
      };
    },

    /** Whether the screen is to sleep, wake or be left as it is. */
    power(): Power {
      return powerOf(session);
    },

    /** The page has asked what to show, and said what is on screen now. */
    pagePolled(showing: Showing): void {
      const now = deps.uptime();
      if (pageSince === null || now - page.polledAt > ALIVE_SILENCE_MS) pageSince = now;
      page = { showing, polledAt: now };
    },

    /** False once the page has been silent so long that it has crashed or hung. */
    pageAlive(): boolean {
      return deps.uptime() - page.polledAt <= ALIVE_SILENCE_MS;
    },

    /** Whether the page has run long enough to be known to work, and still does. */
    pageProven(): boolean {
      if (pageSince === null || page.polledAt - pageSince < PROVEN_MS) return false;
      return deps.uptime() - page.polledAt <= ALIVE_SILENCE_MS;
    },

    /** Forgets how long the page has run, because nobody could have seen it. */
    restartPageRun(): void {
      pageSince = null;
    },

    pollSeconds(): number {
      if (session === null) return UNPAIRED_POLL_SECONDS;
      const poll = Math.min(Math.max(1, session.pollSeconds), MAX_POLL_SECONDS);
      // One failure says nothing yet, so the next check-in comes soon.
      const unsure = session.online && session.failedAt !== null;
      return unsure ? Math.min(RETRY_SECONDS, poll) : poll;
    },

    async pair(address: string, code: string): Promise<{ ok: true } | { error: string }> {
      if (session !== null || pairing) return { error: ALREADY_PAIRED };
      pairing = true;
      try {
        const result = await createServerClient(address, deps.fetch).pair(code);
        if (result.kind === "rejected") return { error: NOT_RECOGNIZED };
        if (result.kind === "unreachable" && result.limited) return { error: TOO_MANY_TRIES };
        if (result.kind !== "ok") return { error: NOT_REACHED };

        // Must not delete what is written next.
        await erased;
        const device = pairingOf(result.data);
        await savePairing(address, device);
        session = openSession(device, contentOf(null), true);
        return { ok: true };
      } finally {
        pairing = false;
      }
    },

    /** The screen this player holds a token for, or null. */
    screen(): { screenId: string; token: string } | null {
      return session && { screenId: session.screenId, token: session.token };
    },

    /** The server it was last paired with, or empty. */
    serverUrl(): string {
      return serverUrl;
    },

    /**
     * Plays a screen LyneSign has given this Pi. The token is on the card when
     * this resolves. Another screen's content and records are erased first. The
     * same screen stays up, in a new session, so that answers still coming for
     * the old token are ignored.
     */
    async adopt(address: string, given: PairResponse): Promise<void> {
      const device = pairingOf(given);
      pairing = true;
      try {
        if (session !== null && session.screenId !== device.screenId) await unpair();
        // Must not delete what is written next.
        await erased;
        const old = session;
        if (old === null) {
          await savePairing(address, device);
          session = openSession(device, contentOf(null), true);
          return;
        }
        if (old.token === device.deviceToken && serverUrl === address) return;

        old.replaced = true;
        try {
          await savePairing(address, device);
        } finally {
          old.replaced = false;
        }
        session = {
          ...openSession(device, old.active, old.online),
          announced: old.announced,
          lowSpace: old.lowSpace,
          previous: old.previous,
          saved: old.saved,
          unavailable: old.unavailable,
          stored: old.stored,
          storedFiles: old.storedFiles,
          breaks: old.breaks,
          lastBreaks: old.lastBreaks,
          trivia: old.trivia,
          lastTrivia: old.lastTrivia,
          network: old.network,
          adIds: old.adIds,
          hours: old.hours,
          asides: old.asides,
        };
      } finally {
        pairing = false;
      }
    },

    /** Forgets the screen and all that belongs to it. */
    async drop(): Promise<void> {
      if (session !== null) await unpair();
    },

    /** Queues a play record. A report the server would reject is ignored. */
    async aired(report: AiredReport): Promise<void> {
      const s = session;
      if (s === null) return;
      const credit = creditFor(s, report);
      if (credit === null) return;

      // One bad record would make the server reject its whole batch.
      const airedAt = new Date(report.startedAt);
      const durationSeconds = Math.round(report.durationSeconds);
      if (Number.isNaN(airedAt.getTime())) return;
      if (!(durationSeconds >= 0 && durationSeconds <= MAX_DURATION_SECONDS)) return;

      await queue.add({
        ...credit,
        id: randomUUID(),
        screenId: s.screenId,
        airedAt: airedAt.toISOString(),
        durationSeconds,
        // The report arrives as the turn ends, so it began this long before now.
        clock: { run, at: deps.uptime() - report.durationSeconds * 1000 },
      });
    },
  };
}

/** The fields of a pairing, and nothing else a reply carries. */
function pairingOf({ deviceToken, screenId, pollIntervalSeconds }: PairResponse): PairResponse {
  return { deviceToken, screenId, pollIntervalSeconds };
}

/** Whom a play record is for, or null when the report names nothing that was sent here. */
function creditFor(s: Session, { contentKey, mediaAssetId, sponsorId, adId }: AiredReport) {
  if (adId !== undefined) {
    return s.adIds.has(adId) ? { source: "network" as const, adId } : null;
  }

  if (sponsorId !== undefined) {
    const known = [s.breaks, s.lastBreaks, s.trivia, s.lastTrivia].some((plan) =>
      plan?.sponsors.some((sponsor) => sponsor.id === sponsorId),
    );
    return known ? { source: "break" as const, sponsorId } : null;
  }

  const content = [s.active, s.previous].find((c) => c?.key === contentKey);
  const source = content?.origin.source ?? "none";
  if (!content || source === "none") return null;
  if (mediaAssetId !== null && !hasAsset(content, mediaAssetId)) return null;
  return { ...content.origin, source, mediaAssetId };
}

/** Every sponsor the latest sync named, for the weather or for trivia. */
function sponsorsOf({ breaks, trivia }: Session) {
  return [...(breaks?.sponsors ?? []), ...(trivia?.sponsors ?? [])];
}

/** The files the breaks and the ads need on the card. */
function asideIds(session: Session): string[] {
  return [
    ...sponsorsOf(session).map((sponsor) => sponsor.logo.mediaId),
    ...(session.network?.ads.map((ad) => ad.media.mediaId) ?? []),
  ];
}

function identityOf(content: Content): string {
  return JSON.stringify([content.key, content.origin]);
}

function hasAsset({ files, playable }: Content, id: string): boolean {
  if (files.has(id)) return true;
  return playable.kind === "playlist" && playable.items.some((item) => item.mediaAssetId === id);
}

function logFault(what: string, err: unknown): void {
  console.error(`${what} failed.`, err);
}

/** Runs a storage task whose failure must not stop the player. */
async function attempt<T>(what: string, task: () => Promise<T>): Promise<T | undefined> {
  try {
    return await task();
  } catch (err) {
    logFault(what, err);
    return undefined;
  }
}
