// Draws one canvas manifest and plays it. Shared by the dashboard preview and the
// Vite-built player page, so it is styled inline only: no Tailwind, no Next.

import * as React from "react";
import { format } from "date-fns";
import { useReleaseVideo } from "./use-release-video";

import type {
  CanvasManifest,
  CanvasManifestFrame,
  CanvasManifestPanel,
} from "@/lib/player/canvas-manifest";

export interface CanvasPlayerProps {
  manifest: CanvasManifest;
  /** The box the canvas is scaled to fit into, in CSS pixels. */
  width: number;
  height: number;
  /** When false every panel holds its current frame. */
  playing?: boolean;
  /** When false, web frames get no turns. One already on screen finishes its turn. */
  online?: boolean;
  /** Change it to return every panel to its first frame. */
  restartNonce?: number;
  /** Drawn over the canvas while no panel has anything to show. */
  fallback?: React.ReactNode;
  /** Called each time a frame completes its dwell. A picture or video counts
   * only if it could be seen. */
  onShown?: (
    frame: CanvasManifestFrame,
    startedAt: Date,
    seconds: number,
  ) => void;
}

/** Fallback seconds for a frame whose manifest duration is not positive, so a
 * panel never stalls forever on a single frame. */
const MIN_FRAME_SECONDS = 3;

/** How long a picture or video that failed to load is skipped before it is tried
 * again. A screen runs unattended, so a short outage must not be permanent. */
const FAILED_MEDIA_RETRY_MS = 60_000;

/** A picture that has not loaded, or a video that has not moved, for this long
 * counts as failed. Only time with the page in view is counted. */
const STALLED_MEDIA_MS = 30_000;

const INK = "#1B2A45";

const FILL: React.CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
  boxSizing: "border-box",
};

const CENTERED: React.CSSProperties = {
  ...FILL,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  textAlign: "center",
};

export function CanvasPlayer({
  manifest,
  width,
  height,
  playing = true,
  online = true,
  restartNonce = 0,
  fallback,
  onShown,
}: CanvasPlayerProps): React.JSX.Element {
  const [blank, setBlank] = React.useState<ReadonlySet<string>>(() => new Set());
  const reportBlank = React.useCallback((id: string, isBlank: boolean) => {
    setBlank((previous) => {
      if (previous.has(id) === isBlank) return previous;
      const next = new Set(previous);
      if (isBlank) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const scale = Math.min(width / manifest.width, height / manifest.height);
  const { color, imageUrl } = manifest.background;

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        overflow: "hidden",
        backgroundColor: "#000000",
      }}
    >
      <div
        data-testid="canvas-stage"
        style={{
          position: "absolute",
          left: (width - manifest.width * scale) / 2,
          top: (height - manifest.height * scale) / 2,
          width: manifest.width,
          height: manifest.height,
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
          overflow: "hidden",
          fontFamily: "system-ui, sans-serif",
          lineHeight: 1.4,
          backgroundColor: color ?? "#000000",
          backgroundImage: imageUrl ? `url("${imageUrl}")` : undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        {manifest.panels.map((panel) => (
          <PanelView
            key={`${panel.id}-${restartNonce}`}
            panel={panel}
            playing={playing}
            online={online}
            onShown={onShown}
            onBlank={reportBlank}
          />
        ))}
      </div>
      {manifest.panels.every((panel) => blank.has(panel.id)) && fallback}
    </div>
  );
}

/** The media URLs to skip for now. Each one expires on its own timer, so a
 * jump in the system clock cannot strand it, and a freshly signed URL is never
 * held back by an older one. */
function useFailedMedia(): [ReadonlySet<string>, (url: string) => void] {
  const [failed, setFailed] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const timers = React.useRef(new Map<string, number>());

  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const markFailed = React.useCallback((url: string) => {
    if (timers.current.has(url)) return;
    setFailed((previous) => new Set(previous).add(url));
    const timer = window.setTimeout(() => {
      timers.current.delete(url);
      setFailed((previous) => {
        const next = new Set(previous);
        next.delete(url);
        return next;
      });
    }, FAILED_MEDIA_RETRY_MS);
    timers.current.set(url, timer);
  }, []);

  return [failed, markFailed];
}

/** The link of the picture or video a frame shows, if it shows one. */
function mediaUrlOf(frame: CanvasManifestFrame): string | undefined {
  return frame.image?.url ?? frame.video?.url;
}

/** One panel, cycling its own frames on its own timer. */
function PanelView({
  panel,
  playing,
  online,
  onShown,
  onBlank,
}: {
  panel: CanvasManifestPanel;
  playing: boolean;
  online: boolean;
  onShown: CanvasPlayerProps["onShown"];
  onBlank: (id: string, blank: boolean) => void;
}) {
  // `turn` counts completed dwells, so a panel with a single frame still arms a
  // new timer each time round.
  const [position, setPosition] = React.useState({ cursor: 0, turn: 0 });
  const [failed, markFailed] = useFailedMedia();
  // The media that failed, or whose turn went by, since anything was last seen.
  // It outlasts the retry pause, so a rotation of any length adds up.
  const [missed, setMissed] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const miss = React.useCallback((url: string) => {
    setMissed((previous) => new Set(previous).add(placeOf(url)));
  }, []);
  const fail = React.useCallback(
    (url: string) => {
      miss(url);
      markFailed(url);
    },
    [miss, markFailed],
  );

  // The turn of the web frame that was last on screen with a connection.
  const [webTurn, setWebTurn] = React.useState<string>();
  const turnOf = (frame: CanvasManifestFrame) => `${position.turn} ${frame.id}`;
  const offline = (frame: CanvasManifestFrame) =>
    frame.kind === "web" && !online && turnOf(frame) !== webTurn;
  const playable = (frame: CanvasManifestFrame) => {
    const url = mediaUrlOf(frame);
    return !offline(frame) && !(url && failed.has(url));
  };

  const count = panel.frames.length;
  let index = -1;
  for (let step = 0; step < count && index === -1; step++) {
    const candidate = (position.cursor + step) % count;
    if (playable(panel.frames[candidate])) index = candidate;
  }
  // Pin the cursor to the frame on screen, so a skipped frame that becomes
  // playable again waits for its turn and does not cut this one short.
  if (index !== -1 && index !== position.cursor) {
    setPosition({ ...position, cursor: index });
  }

  const frame: CanvasManifestFrame | undefined = panel.frames[index];
  const frameId = frame?.id;
  const url = frame && mediaUrlOf(frame);
  if (online && frame?.kind === "web" && turnOf(frame) !== webTurn) {
    setWebTurn(turnOf(frame));
  }
  /** No other frame could take over from the one on screen. */
  const alone = panel.frames.every(
    (other, i) => i === index || !playable(other),
  );

  // Whether the picture or video of the frame on screen has been seen. Forgotten
  // when the frame leaves, because it comes back as a new element.
  const [media, setMedia] = React.useState({ frameId, seen: false });
  if (media.frameId !== frameId) setMedia({ frameId, seen: false });
  const seen = media.frameId === frameId && media.seen;
  const markSeen = React.useCallback(() => {
    setMedia((current) =>
      current.seen ? current : { ...current, seen: true },
    );
    setMissed((current) => (current.size === 0 ? current : new Set()));
  }, []);
  // How many seconds to wait for a frame whose dwell was not enough to load it.
  const patience = React.useRef(new Map<string, number>());

  const seconds =
    frame && frame.durationSeconds > 0
      ? frame.durationSeconds
      : MIN_FRAME_SECONDS;

  // Read through a ref when the timer fires, so a parent re-render or a
  // re-fetched manifest never restarts a dwell already under way.
  const latest = React.useRef({ frame, onShown, url, seen, alone });
  React.useEffect(() => {
    latest.current = { frame, onShown, url, seen, alone };
  });

  React.useEffect(() => {
    if (!playing || frameId === undefined) return;
    const startedAt = new Date();
    let inView = !document.hidden;
    const watch = () => {
      if (document.hidden) inView = false;
    };
    document.addEventListener("visibilitychange", watch);
    let waited = seconds;
    const end = () => {
      const current = latest.current;
      if (current.url === undefined || current.seen) {
        if (current.frame) {
          current.onShown?.(current.frame, startedAt, seconds);
        }
      } else if (inView) {
        miss(current.url);
        // With nothing to take over, it is left to load, and the watchdog
        // decides. Otherwise it is waited for longer the next time.
        if (!current.alone) {
          patience.current.set(
            frameId,
            Math.min(waited * 2, STALLED_MEDIA_MS / 1000),
          );
          markFailed(current.url);
        }
      }
      setPosition((p) => ({ cursor: index + 1, turn: p.turn + 1 }));
    };
    let timer = window.setTimeout(() => {
      const { url, seen } = latest.current;
      const longest = patience.current.get(frameId) ?? seconds;
      if (url === undefined || seen || longest <= seconds) return end();
      waited = longest;
      timer = window.setTimeout(end, (longest - seconds) * 1000);
    }, seconds * 1000);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [playing, frameId, index, seconds, position.turn, miss, markFailed]);

  // A whole round went by with nothing to see. The panel stays blank until
  // something can be seen, so trying again does not uncover an empty box.
  const roundMissed = panel.frames.every((other) => {
    const link = mediaUrlOf(other);
    return offline(other) || (link !== undefined && missed.has(placeOf(link)));
  });
  const blank =
    index === -1 || (roundMissed && url !== undefined && !seen);
  React.useEffect(() => onBlank(panel.id, blank), [onBlank, panel.id, blank]);

  if (!frame) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: panel.x,
        top: panel.y,
        width: panel.width,
        height: panel.height,
        zIndex: panel.zIndex,
        overflow: "hidden",
      }}
    >
      <FrameView
        key={frame.id}
        frame={frame}
        panel={panel}
        onSeen={markSeen}
        onError={fail}
      />
    </div>
  );
}

/** CSS `object-fit` for a picture frame's stored `mode`. Unknown modes fit. */
function objectFitFor(
  mode: string | null | undefined,
): React.CSSProperties["objectFit"] {
  switch (mode) {
    case "cover":
    case "contain":
    case "fill":
    case "none":
      return mode;
    case "stretch":
      return "fill";
    default:
      return "contain";
  }
}

/** Font size in canvas pixels, derived from the panel rather than the window. */
function fontSizeFor(
  panel: CanvasManifestPanel,
  lines: number,
  columns: number,
): number {
  return Math.max(
    16,
    Math.round(Math.min(panel.height / lines, panel.width / columns)),
  );
}

function FrameView({
  frame,
  panel,
  onSeen,
  onError,
}: {
  frame: CanvasManifestFrame;
  panel: CanvasManifestPanel;
  onSeen: () => void;
  onError: (url: string) => void;
}) {
  switch (frame.kind) {
    case "image":
      return frame.image ? (
        <ImageView image={frame.image} onSeen={onSeen} onError={onError} />
      ) : null;
    case "video":
      return frame.video ? (
        <VideoView url={frame.video.url} onSeen={onSeen} onError={onError} />
      ) : null;
    case "text":
      return (
        <div
          style={{
            ...CENTERED,
            overflow: "auto",
            padding: 12,
            backgroundColor: "#ffffff",
            color: INK,
            fontSize: fontSizeFor(panel, 6, 16),
          }}
        >
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
            {frame.text?.body}
          </p>
        </div>
      );
    case "web":
      return (
        <iframe
          src={frame.web?.url}
          title="Web frame"
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          style={{ ...FILL, border: 0, backgroundColor: "#ffffff" }}
        />
      );
    case "clock":
      return (
        <ClockView clock={frame.clock} fontSize={fontSizeFor(panel, 3, 12)} />
      );
    default:
      return null;
  }
}

function watchVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Calls `onStall` after 30 seconds in view without a change of `progress`,
 * unless `done`. */
function useStallWatch(
  done: boolean,
  progress: unknown,
  onStall: () => void,
): void {
  const hidden = React.useSyncExternalStore(
    watchVisibility,
    () => document.hidden,
    () => false,
  );
  const latest = React.useRef(onStall);
  React.useEffect(() => {
    latest.current = onStall;
  });
  React.useEffect(() => {
    if (done || hidden) return;
    const timer = window.setTimeout(() => latest.current(), STALLED_MEDIA_MS);
    return () => window.clearTimeout(timer);
  }, [done, hidden, progress]);
}

function ImageView({
  image,
  onSeen,
  onError,
}: {
  image: NonNullable<CanvasManifestFrame["image"]>;
  onSeen: () => void;
  onError: (url: string) => void;
}) {
  const [loaded, setLoaded] = React.useState(false);
  useStallWatch(loaded, placeOf(image.url), () => onError(image.url));

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.url}
      alt=""
      style={{ ...FILL, objectFit: objectFitFor(image.mode) }}
      onLoad={() => {
        setLoaded(true);
        onSeen();
      }}
      onError={() => onError(image.url)}
    />
  );
}

/** The link without its signature, which changes each time it is issued. */
function placeOf(url: string): string {
  return url.split("?", 1)[0];
}

/** A looping video. Changing the link of a video element starts it over, so a
 * link that was only signed again waits until the one in use stops working. */
function VideoView({
  url,
  onSeen,
  onError,
}: {
  url: string;
  onSeen: () => void;
  onError: (url: string) => void;
}) {
  const [src, setSrc] = React.useState(url);
  if (placeOf(src) !== placeOf(url)) setSrc(url);

  const fail = () => (src === url ? onError(url) : setSrc(url));

  // A video can freeze without ever reporting an error.
  const [time, setTime] = React.useState(0);
  useStallWatch(false, `${time} ${src}`, fail);
  const element = useReleaseVideo();

  return (
    <video
      ref={element}
      src={src}
      style={{ ...FILL, objectFit: "contain", backgroundColor: "#000000" }}
      muted
      playsInline
      autoPlay
      loop
      onPlaying={onSeen}
      onTimeUpdate={(event) => {
        const reached = event.currentTarget.currentTime;
        if (reached > 0) onSeen();
        setTime(reached);
      }}
      onError={fail}
    />
  );
}

/** A ticking clock frame. Shape comes from date-fns, the zone shift from `Intl`,
 * mirroring the static editor preview. */
function ClockView({
  clock,
  fontSize,
}: {
  clock: CanvasManifestFrame["clock"];
  fontSize: number;
}) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!clock) return null;

  let zoned = now;
  if (clock.timeZone) {
    try {
      const shifted = new Date(
        now.toLocaleString("en-US", { timeZone: clock.timeZone }),
      );
      if (!Number.isNaN(shifted.getTime())) zoned = shifted;
    } catch {
      zoned = now;
    }
  }

  const parts: string[] = [];
  if (clock.label && clock.label.trim()) parts.push(clock.label.trim());
  if (clock.showDate) parts.push(format(zoned, "EEEE, d MMMM yyyy"));
  if (clock.showTime) {
    parts.push(format(zoned, clock.showSeconds ? "HH:mm:ss" : "HH:mm"));
  }
  const text = parts.length > 0 ? parts.join("  |  ") : "Clock";

  return (
    <div
      data-clock-style={clock.style}
      style={{
        ...CENTERED,
        padding: 8,
        backgroundColor: INK,
        color: "#ffffff",
        fontWeight: 500,
        fontSize,
      }}
    >
      <span>{text}</span>
    </div>
  );
}
