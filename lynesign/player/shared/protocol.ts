// The shapes shared by the agent and the page it serves. Type imports only, so
// nothing from the server is bundled into the player.

import type { CanvasManifest } from "../../src/lib/player/canvas-manifest";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { PlaybackEventInput } from "../../src/lib/validation/analytics";

export type PlayableContent =
  | { kind: "playlist"; items: ManifestItem[] }
  | { kind: "canvas"; canvas: CanvasManifest }
  | { kind: "idle" };

export type PlayerState =
  | { status: "unpaired"; serverUrl: string }
  | { status: "ready"; online: boolean; contentKey: string; content: PlayableContent };

/** What the server answers to a sync, as far as the player uses it. */
export type SyncResponse = {
  screenId: string;
  pollIntervalSeconds: number;
  source: "campaign" | "schedule" | "canvas" | "playlist" | "none";
  campaign: { id: string } | null;
  schedule: { id: string } | null;
  playlist: { id: string; items: ManifestItem[] } | null;
  canvas: CanvasManifest | null;
};

/** What the page says is on its screen each time it asks for the state. */
export type Showing = "content" | "idle";

/** What the page tells the agent it has just shown. */
export type AiredReport = {
  contentKey: string;
  mediaAssetId: string | null;
  startedAt: string;
  durationSeconds: number;
};

/** A play record as the server accepts it. */
export type AiredEvent = PlaybackEventInput;
