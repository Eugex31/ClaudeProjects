// Plays a playlist on the screen, one item at a time. An item keeps the link it
// started with for the whole of its turn, so a file that finishes downloading or
// a renewed link never starts it over. An item that cannot be played loses its
// turn and gets another one on the next round. When a break is due, it goes
// between two items: an item is never cut short for one. A break is the weather,
// a trivia question, a picture puzzle or a network ad. The first three take turns
// at one timing, each ad has its own, and one goes at a time. With nothing of the
// customer's own to play, breaks follow one another: the weather, trivia and
// puzzles without waiting, each ad still at its own minutes, and the logo in
// between when none is due.

import * as React from "react";

import { useReleaseVideo } from "../../src/components/player/use-release-video";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { TriviaQuestionSent } from "../../src/lib/trivia/types";
import type { WeatherView } from "../../src/lib/weather/types";
import type { PlayerAd, PlayerBreaks } from "../shared/protocol";
import type { Banner } from "./card-stage";
import { makePuzzle, type Puzzle } from "./puzzle/make";
import { PuzzleCard } from "./puzzle-card";
import { TriviaCard } from "./trivia-card";
import { WeatherCard } from "./weather-card";

/** Seconds for a picture or web page whose duration is not positive. */
const MIN_STILL_SECONDS = 3;
/** A picture that has not loaded, or a video that has not moved, for this long is given up. */
const STALL_MS = 30_000;
/** The pause after a whole round in which nothing could be played. */
const RETRY_ROUND_MS = 10_000;
/** The longest a video ad plays. */
const MAX_AD_VIDEO_SECONDS = 60;
/** Time to read a question and see its answer, however short breaks are set. */
const MIN_TRIVIA_SECONDS = 12;
/** Time to compare two pictures, however short breaks are set. */
const MIN_PUZZLE_SECONDS = 20;
/** The order the breaks of one timing take their turns in. */
const CARDS = ["weather", "trivia", "spot"] as const;

const FILL: React.CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
  border: 0,
};

/** The most a picture or video is stretched out of shape to cover the screen. */
const MAX_STRETCH = 1.35;

type Fit = "fill" | "contain";

/**
 * Auto adjustment. Content close to the screen's shape is stretched over all of
 * it, so there are no bars and nothing is cut off. Content of a very different
 * shape, such as portrait on a landscape screen, would be deformed, so it is
 * shown whole instead.
 */
function fitFor(box: Element, width: number, height: number): Fit {
  const stretch = box.clientWidth / box.clientHeight / (width / height);
  // A size that is not known gives a stretch that fails this test.
  return Math.max(stretch, 1 / stretch) <= MAX_STRETCH ? "fill" : "contain";
}

const LOGO_URL = new URL("../../public/logo.png", import.meta.url).href;

export function IdleScreen(): React.JSX.Element {
  return (
    <div
      data-idle
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#000000",
      }}
    >
      {/* A background, so that the only <img> on screen is one being played. */}
      <div
        role="img"
        aria-label="LyneSign"
        style={{
          width: "30vw",
          height: "40vh",
          background: `url("${LOGO_URL}") center / contain no-repeat`,
          opacity: 0.85,
        }}
      />
    </div>
  );
}

export interface PlaylistPlayerProps {
  items: ManifestItem[];
  /** When false, web pages get no turns. One already on screen finishes its turn. */
  online: boolean;
  /** Called each time an item has had its turn on screen. */
  onShown: (item: ManifestItem, startedAt: Date, seconds: number) => void;
  /** Null for no breaks. */
  breaks: PlayerBreaks | null;
  /** Called each time a break has had a sponsor's banner on screen. */
  onBreakShown: (sponsorId: string, startedAt: Date, seconds: number) => void;
  /** Called each time a network ad has been on screen. */
  onAdShown: (adId: string, startedAt: Date, seconds: number) => void;
  /** Outlives this player, which is replaced when the content changes. */
  breakLogRef: React.RefObject<BreakLog>;
}

/** What a screen remembers about its breaks from one content to the next. */
export type BreakLog = {
  /**
   * When the weather, a question or a puzzle was last on screen, or before that,
   * when content first was.
   * These times are on the clock that never jumps, unlike the wall clock of a Pi 4.
   */
  weather: number | null;
  /** How many breaks have had a sponsor, which says whose turn it is. */
  turns: number;
  /** Which of the three had the last of their breaks. */
  last: (typeof CARDS)[number] | null;
  /** The questions asked since all were last asked, in the order they were. */
  asked: Set<string>;
  /** The scene of the last puzzle, which the next one is not. */
  scene: string | null;
  /** By campaign: when its ad last had its turn, or for one yet to, when it arrived. */
  ads: Map<string, { at: number; shown: boolean }>;
};

/** A break on screen, with what it had when it began: an ad, question, puzzle or weather. */
type Pause = {
  seconds: number;
  /** When it began, on the clock that never jumps. */
  began: number;
  ad: PlayerAd | null;
  sponsor: PlayerBreaks["sponsors"][number] | null;
  question: TriviaQuestionSent | null;
  puzzle: Puzzle | null;
};

type Turn = {
  /** Counts up, so that every turn gets elements of its own. */
  number: number;
  /** Whose turn it is or was, as it was when the turn began, and its place. */
  item: ManifestItem | null;
  index: number;
  over: boolean;
  /** Turns in a row that could not be played. */
  failures: number;
  /** A whole round failed, and the next one has not started yet. */
  resting: boolean;
};

const FIRST_TURN: Turn = {
  number: 0,
  item: null,
  index: 0,
  over: true,
  failures: 0,
  resting: false,
};

export function PlaylistPlayer({
  items,
  online,
  onShown,
  breaks,
  onBreakShown,
  onAdShown,
  breakLogRef,
}: PlaylistPlayerProps): React.JSX.Element {
  const [turn, setTurn] = React.useState(FIRST_TURN);
  const [pause, setPause] = React.useState<Pause | null>(null);

  React.useEffect(() => {
    breakLogRef.current.weather ??= performance.now();
  }, [breakLogRef]);

  const canShow = (item: ManifestItem) => online || item.kind !== "WEB";
  const count = items.filter(canShow).length;
  /** Nothing of the customer's own to play, so the breaks are all there is to show. */
  const alone = count === 0;

  if (turn.over && !turn.resting && !pause && count > 0) {
    const index = nextIndex(items, turn, canShow);
    setTurn({ ...turn, number: turn.number + 1, item: items[index], index, over: false });
  }

  React.useEffect(() => {
    if (!turn.resting) return;
    const timer = window.setTimeout(
      () => setTurn((current) => ({ ...current, resting: false })),
      RETRY_ROUND_MS,
    );
    return () => window.clearTimeout(timer);
  }, [turn.resting]);

  /** Something can be seen, so the run of failures is over. */
  const started = React.useCallback(() => {
    setTurn((current) => (current.failures === 0 ? current : { ...current, failures: 0 }));
  }, []);

  const finish = (number: number, failed: boolean) => {
    setTurn((current) => {
      if (current.number !== number || current.over) return current;
      const failures = failed ? current.failures + 1 : current.failures;
      return { ...current, over: true, failures, resting: failed && failures % count === 0 };
    });
  };

  /**
   * The break to show now that an item has had its turn, or that there is no
   * item to show, or null when none is due. Only one is given: of the weather and the ads that are due, the one
   * waiting longest. The others stay due for the gaps after.
   */
  const dueBreak = (): Pause | null => {
    const log = breakLogRef.current;
    if (!breaks) return null;
    const now = performance.now();
    const { seconds, weather, trivia, spot, sponsors, ads } = breaks;
    const ready = { weather: weather !== null, trivia: trivia.length > 0, spot };

    let next: { ad: PlayerAd | null; since: number } | null = null;
    // With nothing to go between, the weather and the others do not wait, and
    // any ad that is due goes ahead of them.
    const cardDue = alone ? now : (log.weather ?? now) + breaks.everySeconds * 1000;
    if (CARDS.some((card) => ready[card]) && cardDue <= now) {
      next = { ad: null, since: alone ? Infinity : cardDue };
    }
    for (const ad of ads) {
      let last = log.ads.get(ad.id);
      if (!last) log.ads.set(ad.id, (last = { at: now, shown: false }));
      // One the screen has only just received is due at once.
      const since = last.shown ? last.at + ad.everySeconds * 1000 : last.at;
      if (since <= now && (!next || since < next.since)) next = { ad, since };
    }
    if (!next) return null;
    // An ad is marked only once its turn ends, so that one a change of content
    // cut short is still due.
    if (next.ad) {
      return { seconds, began: now, ad: next.ad, sponsor: null, question: null, puzzle: null };
    }
    // Counts from here too, in case a change of content cuts this one short.
    log.weather = now;
    const sponsor = sponsors.length > 0 ? sponsors[log.turns++ % sponsors.length] : null;
    // The first with something to show, counting on from the last.
    const from = log.last ? CARDS.indexOf(log.last) : -1;
    const card = CARDS.map((_, i) => CARDS[(from + 1 + i) % CARDS.length]).find((c) => ready[c])!;
    log.last = card;
    const question = card === "trivia" ? nextQuestion(log.asked, trivia) : null;
    const puzzle = card === "spot" ? makePuzzle(log.scene) : null;
    if (puzzle) log.scene = puzzle.scene;
    const least = question ? MIN_TRIVIA_SECONDS : puzzle ? MIN_PUZZLE_SECONDS : 0;
    return {
      seconds: Math.max(least, seconds),
      began: now,
      ad: null,
      sponsor,
      question,
      puzzle,
    };
  };

  // With nothing to play, no item ends for a break to follow. An ad that is not
  // due yet is looked for again.
  React.useLayoutEffect(() => {
    if (!alone || !turn.over || pause) return;
    let timer: number | undefined;
    const begin = () => {
      const next = dueBreak();
      if (next) setPause(next);
      else timer = window.setTimeout(begin, 1000);
    };
    begin();
    return () => window.clearTimeout(timer);
  });

  const onScreen = turn.over ? null : turn.item;
  // After a failed round the idle screen stays up until something can be seen.
  const idle = !pause && (onScreen === null || (turn.failures > 0 && turn.failures >= count));

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      {onScreen && (
        <Slide
          key={turn.number}
          item={onScreen}
          onStarted={started}
          onDone={(shown) => {
            finish(turn.number, shown === null);
            if (!shown) return;
            onShown(onScreen, shown.startedAt, shown.seconds);
            setPause(dueBreak());
          }}
        />
      )}
      {pause?.ad && (
        <Ad
          key={`${pause.ad.id} ${pause.began}`}
          ad={pause.ad}
          seconds={pause.seconds}
          onDone={(shown) => {
            // One that could not be shown waits its minutes too.
            breakLogRef.current.ads.set(pause.ad!.id, { at: pause.began, shown: true });
            setPause(null);
            if (shown) onAdShown(pause.ad!.id, shown.startedAt, shown.seconds);
          }}
        />
      )}
      {pause && !pause.ad && (
        <Break
          // Each break its own, also when one follows another.
          key={pause.began}
          seconds={pause.seconds}
          banner={
            pause.sponsor ? { url: pause.sponsor.logoUrl, video: pause.sponsor.video } : null
          }
          weather={breaks?.weather ?? null}
          question={pause.question}
          puzzle={pause.puzzle}
          onDone={(withBanner) => {
            breakLogRef.current.weather = performance.now();
            setPause(null);
            if (pause.sponsor && withBanner) {
              onBreakShown(pause.sponsor.id, withBanner.startedAt, withBanner.seconds);
            }
          }}
        />
      )}
      {idle && <IdleScreen />}
    </div>
  );
}

/**
 * The first question not yet asked. Once all have been, they come round again,
 * and not with the one just asked.
 */
function nextQuestion(asked: Set<string>, questions: TriviaQuestionSent[]): TriviaQuestionSent {
  let next = questions.find((question) => !asked.has(question.id));
  if (!next) {
    const last = [...asked].at(-1);
    asked.clear();
    next = questions.find((question) => question.id !== last) ?? questions[0];
  }
  asked.add(next.id);
  return next;
}

/** The place of the item after the one that had the last turn. */
function nextIndex(
  items: ManifestItem[],
  { item, index }: Turn,
  canShow: (item: ManifestItem) => boolean,
): number {
  const at = items.findIndex((other) => other.id === item?.id);
  // An item that has left the list: what followed it has moved into its place.
  const start = at === -1 ? index : at + 1;
  for (let step = 0; step < items.length; step++) {
    const candidate = (start + step) % items.length;
    if (canShow(items[candidate])) return candidate;
  }
  return 0;
}

/** What a turn put on screen, or null when it could not be played. */
type Shown = { startedAt: Date; seconds: number } | null;

type SlideProps = {
  item: ManifestItem;
  onStarted: () => void;
  onDone: (shown: Shown) => void;
};

/** Runs `callback` the first time only, and never changes identity. */
function useOnce<T>(callback: (value: T) => void): (value: T) => void {
  // Read through a ref, so that a re-render never restarts a timer.
  const latest = React.useRef(callback);
  React.useEffect(() => {
    latest.current = callback;
  });
  const done = React.useRef(false);
  return React.useCallback((value: T) => {
    if (done.current) return;
    done.current = true;
    latest.current(value);
  }, []);
}

/** One turn of one item. It calls onDone once. */
function Slide({ item, onStarted, onDone }: SlideProps) {
  const finish = useOnce(onDone);

  const View = item.kind === "VIDEO" ? Clip : Still;
  return <View item={item} onStarted={onStarted} finish={finish} />;
}

const noop = () => {};

/**
 * One network ad, over the whole screen: a picture for the length of a break, or
 * a video to its end or a minute. It calls onDone once.
 */
function Ad({
  ad,
  seconds,
  onDone,
}: {
  ad: PlayerAd;
  seconds: number;
  onDone: (shown: Shown) => void;
}) {
  // Kept as it was when the break began, so that a new plan never starts it over.
  const [item] = React.useState<ManifestItem>(() => ({
    id: ad.id,
    mediaAssetId: ad.id,
    kind: ad.kind,
    url: ad.url,
    durationSeconds: ad.kind === "VIDEO" ? MAX_AD_VIDEO_SECONDS : seconds,
    mimeType: null,
    width: null,
    height: null,
  }));

  return (
    <div data-ad style={{ position: "absolute", inset: 0, backgroundColor: "#000000" }}>
      <Slide item={item} onStarted={noop} onDone={onDone} />
    </div>
  );
}

type BreakProps = {
  seconds: number;
  banner: Banner | null;
  /** Null once there is none to show, which ends a weather break. */
  weather: WeatherView | null;
  /** Set for a trivia break. */
  question: TriviaQuestionSent | null;
  /** Set for a puzzle break. */
  puzzle: Puzzle | null;
  /** Told what was shown with the banner drawn, or null when it never was. */
  onDone: (withBanner: Shown) => void;
};

/** One break. It calls onDone once. */
function Break({ seconds, banner, weather, question, puzzle, onDone }: BreakProps) {
  const [start] = React.useState(() => ({ date: new Date(), at: performance.now() }));
  const bannerDrawn = React.useRef(false);
  const finish = useOnce((shownFor: number) =>
    onDone(bannerDrawn.current ? { startedAt: start.date, seconds: shownFor } : null),
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => finish(seconds), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [seconds, finish]);

  // The right answer, or the circles, are up for the last third.
  const [revealed, setRevealed] = React.useState(false);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setRevealed(true), Math.round((seconds * 2) / 3) * 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  // Before the browser paints, so that no empty screen is seen.
  const gone = question === null && puzzle === null && weather === null;
  React.useLayoutEffect(() => {
    if (gone) finish(Math.round((performance.now() - start.at) / 1000));
  }, [gone, start, finish]);

  const drawn = () => {
    bannerDrawn.current = true;
  };
  if (question) {
    return (
      <TriviaCard
        question={question}
        revealed={revealed}
        banner={banner}
        onBannerDrawn={drawn}
      />
    );
  }
  if (puzzle) {
    return (
      <PuzzleCard
        puzzle={puzzle}
        seconds={seconds}
        revealed={revealed}
        banner={banner}
        onBannerDrawn={drawn}
      />
    );
  }
  if (!weather) return null;
  return <WeatherCard weather={weather} banner={banner} onBannerDrawn={drawn} />;
}

type ViewProps = {
  item: ManifestItem;
  onStarted: () => void;
  finish: (shown: Shown) => void;
};

/** A picture or a web page, on screen for its duration. */
function Still({ item, onStarted, finish }: ViewProps) {
  const seconds = item.durationSeconds > 0 ? item.durationSeconds : MIN_STILL_SECONDS;
  // A web page cannot be asked whether it loaded, so its time starts at once.
  const [startedAt, setStartedAt] = React.useState(() =>
    item.kind === "WEB" ? new Date() : null,
  );
  const [fit, setFit] = React.useState<Fit>("contain");

  React.useEffect(() => {
    if (startedAt === null) {
      const timer = window.setTimeout(() => finish(null), STALL_MS);
      return () => window.clearTimeout(timer);
    }
    onStarted();
    const timer = window.setTimeout(() => finish({ startedAt, seconds }), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [startedAt, seconds, onStarted, finish]);

  if (item.kind === "WEB") {
    return (
      <iframe
        src={item.url}
        title="Web content"
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        style={{ ...FILL, backgroundColor: "#ffffff" }}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.url}
      alt=""
      style={{ ...FILL, objectFit: fit }}
      onLoad={(event) => {
        const picture = event.currentTarget;
        setFit(fitFor(picture, picture.naturalWidth, picture.naturalHeight));
        setStartedAt((current) => current ?? new Date());
      }}
      onError={() => finish(null)}
    />
  );
}

/**
 * A video, played to its end or to the duration set for it, whichever is first.
 * The server rounds the length it measured, so a duration within a second of the
 * end means the end.
 */
function Clip({ item, onStarted, finish }: ViewProps) {
  const limit = item.durationSeconds > 0 ? item.durationSeconds : Infinity;
  const startedAt = React.useRef<Date | null>(null);
  // Whole seconds of the clip played so far. Read from the video itself, so a
  // clock that is corrected during playback does not matter.
  const [reached, setReached] = React.useState(0);
  const [fit, setFit] = React.useState<Fit>("contain");
  const element = useReleaseVideo();

  const begin = () => (startedAt.current ??= new Date());
  const played = (seconds: number) => finish({ startedAt: begin(), seconds });

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      const start = startedAt.current;
      finish(start && reached > 0 ? { startedAt: start, seconds: reached } : null);
    }, STALL_MS);
    return () => window.clearTimeout(timer);
  }, [reached, finish]);

  return (
    <video
      ref={element}
      src={item.url}
      style={{ ...FILL, objectFit: fit }}
      muted
      playsInline
      autoPlay
      onLoadedMetadata={(event) => {
        const clip = event.currentTarget;
        setFit(fitFor(clip, clip.videoWidth, clip.videoHeight));
      }}
      onPlaying={() => {
        begin();
        onStarted();
      }}
      onTimeUpdate={(event) => {
        const { currentTime: time, duration } = event.currentTarget;
        const toTheEnd = Math.abs(duration - limit) <= 1;
        if (time >= limit && !toTheEnd) return played(limit);
        if (time > 0) begin();
        setReached((current) => Math.max(current, Math.floor(time)));
      }}
      onEnded={(event) => played(Math.round(event.currentTarget.currentTime))}
      onError={() => finish(null)}
    />
  );
}
