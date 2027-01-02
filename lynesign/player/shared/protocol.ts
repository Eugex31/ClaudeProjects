// The shapes shared by the agent and the page it serves. Type imports only, so
// nothing from the server is bundled into the player.

import type { CanvasManifest } from "../../src/lib/player/canvas-manifest";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { TriviaQuestionSent } from "../../src/lib/trivia/types";
import type { PlaybackEventInput } from "../../src/lib/validation/analytics";
import type { WeatherView } from "../../src/lib/weather/types";

export type PlayableContent =
  | { kind: "playlist"; items: ManifestItem[] }
  | { kind: "canvas"; canvas: CanvasManifest }
  | { kind: "idle" };

export type PlayerState =
  /** `connected` says whether a cable or Wi-Fi has given the Pi an address. */
  | { status: "unpaired"; serverUrl: string; serial: string; connected: boolean }
  /**
   * Enrolled with LyneSign, which has not given it a screen. `refused` says that
   * LyneSign no longer accepts its key, so that it needs a new license code.
   * `online` says that the last check-in reached LyneSign.
   */
  | { status: "waiting"; serial: string; connected: boolean; refused: boolean; online: boolean }
  | {
      status: "ready";
      online: boolean;
      contentKey: string;
      content: PlayableContent;
      /** What to show between the items of a playlist, or with nothing to play. Null for no breaks. */
      breaks: PlayerBreaks | null;
      /** Outside the screen's working hours: nothing is shown or played. */
      asleep?: true;
    };

/**
 * What the screen is to do now, which the kiosk script acts on: `sleep` outside
 * the working hours, `wake` inside them, and `on` when there are none or the
 * time is not known, so that only a screen put to sleep is touched.
 */
export type Power = "sleep" | "wake" | "on";

/** A Wi-Fi network in range. `signal` is its strength, up to 100. */
export type Network = { ssid: string; signal: number };

/**
 * What the agent asks the root helper to do. Each request is a file of its own,
 * `requests/<id>.json` in the player's data folder.
 */
export type HelperRequest = {
  id: string;
  /** Which start of the Pi it was made in, and how many seconds after it. */
  made?: { boot: string; uptime: number };
} & (
  /** `file` is the name of a release in `incoming/`, `<version>.lsrelease`. */
  | { action: "install"; file: string }
  | { action: "timezone"; zone: string }
  | { action: "wifi"; ssid: string; password: string }
  | { action: "reboot" }
);

/**
 * That the player has checked in while no display was connected, or while its
 * screen slept, so that the helper neither keeps nor undoes a new version
 * meanwhile. `no-display.json` in the player's data folder.
 */
export type NoDisplayNote = {
  version: string;
  /** As in a request: which start of the Pi, and how many seconds after it. */
  boot: string;
  uptime: number;
};

/**
 * The breaks as the page is to show them now: the weather, trivia questions,
 * picture puzzles, network ads, or any of them, one at a time between items, or one after
 * another when there are no items.
 */
export type PlayerBreaks = {
  everySeconds: number;
  seconds: number;
  /** Null where there is no weather to show. */
  weather: WeatherView | null;
  /** The questions to ask, in this order, in turn with the weather. Empty for none. */
  trivia: TriviaQuestionSent[];
  /** Whether spot-the-difference puzzles take their turns too. */
  spot: boolean;
  /** Those whose banner is on the card, in the order they take turns. */
  sponsors: { id: string; logoUrl: string; video: boolean }[];
  /** Those whose file is on the card and whose last day is not past, in the order to show those equally due. */
  ads: PlayerAd[];
};

export type PlayerAd = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  url: string;
  /** At most this often on screen. */
  everySeconds: number;
};

/** What the server answers to a sync, as far as the player uses it. */
export type SyncResponse = {
  screenId: string;
  pollIntervalSeconds: number;
  source: "campaign" | "schedule" | "canvas" | "playlist" | "none";
  campaign: { id: string } | null;
  schedule: { id: string } | null;
  playlist: { id: string; items: ManifestItem[] } | null;
  canvas: CanvasManifest | null;
  /**
   * A `BreakPlan`, or null. Checked apart from the rest, so that a bad one does
   * not cost the screen its content.
   */
  breaks?: unknown;
  /** A `TriviaPlan`, or null. Checked apart, as `breaks` is. */
  trivia?: unknown;
  /** A `NetworkPlan`, or null. Checked apart, as `breaks` is. */
  network?: unknown;
  /** `ScreenHours`, or null to stay on. Checked apart, as `breaks` is. */
  hours?: unknown;
};

/** What the page says is on its screen each time it asks for the state. */
export type Showing = "content" | "idle";

/** What the page tells the agent it has just shown. */
export type AiredReport = {
  contentKey: string;
  mediaAssetId: string | null;
  /** Set for a break that showed a sponsor, which has no media asset. */
  sponsorId?: string;
  /** Set for a showing of a network campaign, which has no media asset either. */
  adId?: string;
  startedAt: string;
  durationSeconds: number;
};

/** A play record as the server accepts it. */
export type AiredEvent = PlaybackEventInput;
