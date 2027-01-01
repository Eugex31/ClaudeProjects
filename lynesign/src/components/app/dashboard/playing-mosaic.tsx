"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Film, Globe, Image as ImageIcon, Pause, Play } from "lucide-react";

import { Heading } from "@/components/app/heading";
import { Button } from "@/components/ui/button";
import type { PlayingTile } from "@/lib/dashboard-playing";
import { cn } from "@/lib/utils";

const NAMED_LOCATIONS = 3;
const ICONS = { IMAGE: ImageIcon, VIDEO: Film, WEB: Globe } as const;

const counted = (count: number, word: string) =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/**
 * The first address seen for a file. Each reload of the page signs a new one,
 * and swapping it in would load the file again and restart the clip. An address
 * stops working after a while, and `renew` then takes the newest.
 */
function useHeldUrl(url: string | null): [string | null, () => void] {
  const [held, setHeld] = useState(url);
  if (held === null && url !== null) setHeld(url);
  return [held ?? url, () => setHeld(url)];
}

type PreviewProps = {
  src: string;
  poster: string | null;
  playing: boolean;
  onError: () => void;
};

function Preview({ src, poster, playing, onError }: PreviewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    // React does not write the attribute, and only a muted video may start itself.
    video.muted = true;
    if (!playing) return video.pause();
    // A browser that refuses leaves the poster showing.
    void video.play()?.catch(() => {});
  }, [src, playing]);
  return (
    <video
      ref={ref}
      src={src}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      onError={onError}
      aria-hidden="true"
      className="absolute inset-0 size-full object-contain"
    />
  );
}

function Tile({ tile, large, playing }: { tile: PlayingTile; large: boolean; playing: boolean }) {
  const [image, renewImage] = useHeldUrl(tile.imageUrl);
  const [clip, renewClip] = useHeldUrl(tile.previewUrl);
  const Icon = ICONS[tile.kind];
  const more = tile.locations.length - NAMED_LOCATIONS;
  return (
    <li
      className={cn(
        "flex flex-col overflow-hidden rounded-panel bg-[#1B2A45] text-white ring-1 ring-foreground/10",
        large && "sm:col-span-2 lg:row-span-2",
      )}
    >
      {/* The whole ad shows: it is not cropped, and nothing is written across it. */}
      <div className="relative aspect-video grow overflow-hidden bg-[#0F1829]">
        {clip ? (
          <Preview src={clip} poster={image} playing={playing} onError={renewClip} />
        ) : image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt=""
            onError={renewImage}
            className="absolute inset-0 size-full animate-ls-pan object-contain"
            style={{ animationPlayState: playing ? "running" : "paused" }}
          />
        ) : (
          <Icon aria-hidden="true" className="absolute inset-0 m-auto size-12 text-white/25" />
        )}
        {tile.live ? (
          <span className="absolute top-2 left-2 rounded-btn bg-[#D9A468] px-2 py-0.5 text-xs font-medium text-[#1B2A45]">
            Live
          </span>
        ) : null}
      </div>
      <div className="px-3 py-2">
        <p className={cn("truncate font-display font-semibold", large && "text-lg")}>
          {tile.name}
        </p>
        <p className="text-xs">
          {counted(tile.plays, "play")} on {counted(tile.screens, "screen")}
        </p>
        <p className="truncate text-xs text-[#D9A468]">
          {tile.locations.slice(0, NAMED_LOCATIONS).join(", ")}
          {more > 0 ? ` +${more}` : ""}
        </p>
      </div>
    </li>
  );
}

const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)");

function onMotionChange(changed: () => void): () => void {
  const query = lessMotion();
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/**
 * The most played media of the day, moving, the first one large. It starts still
 * for someone who asks for less motion, and anyone can pause it.
 */
export function PlayingMosaic({ tiles }: { tiles: PlayingTile[] }) {
  // Still on the server, which can not know what the browser asks for.
  const still = useSyncExternalStore(onMotionChange, () => lessMotion().matches, () => true);
  // The button's answer, once pressed, over the browser's setting.
  const [chosen, setPlaying] = useState<boolean | null>(null);
  const playing = chosen ?? !still;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <Heading as="h2" lead="Playing" accent="today" />
        <Button size="sm" variant="outline" onClick={() => setPlaying(!playing)}>
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          {playing ? "Pause" : "Play"}
        </Button>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile, index) => (
          <Tile key={tile.mediaAssetId} tile={tile} large={index === 0} playing={playing} />
        ))}
      </ul>
    </section>
  );
}
