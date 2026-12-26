// What a sync answer means for the player: what to play, which files it needs,
// how to recognize it again and whom to credit for it. No I/O.

import { createHash } from "node:crypto";

import type { NowPlaying } from "../../src/lib/validation/heartbeat";
import type { PlayableContent, SyncResponse } from "../shared/protocol";

export type Content = {
  /** Same key, same playback: signed links and the source are not part of it. */
  key: string;
  playable: PlayableContent;
  /** The link of every file to download, by media asset id. */
  files: Map<string, string>;
  origin: Required<NowPlaying>;
  response: SyncResponse | null;
};

export function contentOf(response: SyncResponse | null): Content {
  const playable = playableOf(response);
  const files = new Map<string, string>();
  mapFiles(playable, (id, url) => {
    files.set(id, url);
    return url;
  });
  const unsigned = mapFiles(playable, () => "");

  return {
    key: createHash("sha256").update(JSON.stringify(unsigned)).digest("hex"),
    playable,
    files,
    origin: {
      source: response?.source ?? "none",
      playlistId: response?.playlist?.id ?? null,
      campaignId: response?.campaign?.id ?? null,
      scheduleRuleId: response?.schedule?.id ?? null,
      canvasId: response?.canvas?.id ?? null,
    },
    response,
  };
}

function playableOf(response: SyncResponse | null): PlayableContent {
  if (response?.canvas) return { kind: "canvas", canvas: response.canvas };
  if (response?.playlist?.items.length) {
    return { kind: "playlist", items: response.playlist.items };
  }
  return { kind: "idle" };
}

/**
 * Replaces the link of every stored file and leaves out what gets null. A web
 * page is not a file, even though its playlist item has a media asset id, so its
 * address is kept. Content left with nothing to show becomes idle.
 */
export function mapFiles(
  content: PlayableContent,
  linkFor: (id: string, url: string) => string | null,
): PlayableContent {
  if (content.kind === "idle") return content;

  if (content.kind === "playlist") {
    const items = content.items.flatMap((item) => {
      if (item.kind === "WEB") return [item];
      const url = linkFor(item.mediaAssetId, item.url);
      return url === null ? [] : [{ ...item, url }];
    });
    return items.length > 0 ? { kind: "playlist", items } : { kind: "idle" };
  }

  const { canvas } = content;
  const { imageUrl, mediaAssetId } = canvas.background;
  const background =
    imageUrl && mediaAssetId
      ? { ...canvas.background, imageUrl: linkFor(mediaAssetId, imageUrl) }
      : canvas.background;
  const panels = canvas.panels.map((panel) => ({
    ...panel,
    frames: panel.frames.flatMap((frame) => {
      const file = frame.image ?? frame.video;
      if (!file) return [frame];
      const url = linkFor(file.mediaAssetId, file.url);
      if (url === null) return [];
      return [
        frame.image
          ? { ...frame, image: { ...frame.image, url } }
          : { ...frame, video: { ...frame.video!, url } },
      ];
    }),
  }));
  return panels.some((panel) => panel.frames.length > 0)
    ? { kind: "canvas", canvas: { ...canvas, background, panels } }
    : { kind: "idle" };
}
