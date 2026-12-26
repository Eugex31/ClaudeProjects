import type { NowPlaying } from "@/lib/validation/heartbeat";

/** Names of the content a report may point at, keyed by id. */
export interface NowPlayingNames {
  campaigns: Map<string, string>;
  rules: Map<string, string>;
  canvases: Map<string, string>;
  playlists: Map<string, string>;
}

/**
 * The words for one screen's report, or null when there is none. A report can
 * carry several ids (a campaign also names its playlist), so the label follows
 * the first one present: campaign, rule, canvas, playlist. An id with no name
 * belongs to content that no longer exists.
 */
export function nowPlayingLabel(np: NowPlaying | null, names: NowPlayingNames): string | null {
  if (!np) return null;
  if (np.source === "none") return "Nothing";

  const tiers = [
    ["Campaign", np.campaignId, names.campaigns],
    ["Schedule", np.scheduleRuleId, names.rules],
    ["Canvas", np.canvasId, names.canvases],
    ["Playlist", np.playlistId, names.playlists],
  ] as const;

  for (const [kind, id, byId] of tiers) {
    if (!id) continue;
    const name = byId.get(id);
    return name === undefined ? "Deleted content" : `${kind}: ${name}`;
  }
  return "Deleted content";
}
