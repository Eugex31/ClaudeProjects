// What the cards of a break share: the sky, a stage the size of a TV that is
// scaled to the window, so that a card looks the same on any screen, and the
// sponsor's banner in its place, named as such. The sky comes with the page and
// the banner from the card: the screen can be offline.

import * as React from "react";

import { useWindowSize } from "./use-window-size";

export type Banner = { url: string; video: boolean };

/** Which way up the screen is. */
export type Way = "landscape" | "portrait";

const SKY_URL = new URL("./sky.jpg", import.meta.url).href;

export const INK = "#111111";

/** The room "Sponsored By" takes right above the banner. No card draws there. */
const LABEL_HEIGHT = 40;

const STAGES = {
  landscape: {
    width: 1920,
    height: 1080,
    banner: { left: 150, top: 772, width: 1620, height: 300 },
  },
  portrait: {
    width: 1080,
    height: 1920,
    banner: { left: 30, top: 1520, width: 1020, height: 189 },
  },
};

export type Place = Record<"left" | "top" | "width" | "height", number>;

export function box({ left, top, width, height }: Place) {
  return {
    position: "absolute",
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  } satisfies React.CSSProperties;
}

export function CardStage({
  name,
  banner,
  onBannerDrawn,
  children,
}: {
  /** Which card it is, for its test ids. */
  name: "weather" | "trivia" | "puzzle";
  /** Null for a break with no sponsor. */
  banner: Banner | null;
  onBannerDrawn: () => void;
  /** What goes on the stage above the banner. */
  children: (way: Way) => React.ReactNode;
}): React.JSX.Element {
  const size = useWindowSize();
  const way = size.height > size.width ? "portrait" : "landscape";
  const stage = STAGES[way];
  const scale = Math.min(size.width / stage.width, size.height / stage.height);

  return (
    <div
      data-testid={`${name}-card`}
      data-layout={way}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        backgroundColor: "#d3dae3",
        backgroundImage: `url(${SKY_URL})`,
        backgroundSize: "cover",
        color: INK,
        fontFamily: "'Poppins', 'Montserrat', Arial, sans-serif",
        lineHeight: 1.15,
      }}
    >
      <div
        data-testid={`${name}-stage`}
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: `${stage.width}px`,
          height: `${stage.height}px`,
          transform: `translate(-50%, -50%) scale(${scale})`,
        }}
      >
        {children(way)}

        {/* A new banner starts afresh, whatever became of the last. */}
        {banner && (
          <Sponsor key={banner.url} banner={banner} at={stage.banner} onDrawn={onBannerDrawn} />
        )}
      </div>
    </div>
  );
}

/** A banner that cannot be shown leaves the sky where it was. */
function Sponsor({ banner, at, onDrawn }: { banner: Banner; at: Place; onDrawn: () => void }) {
  const [broken, setBroken] = React.useState(false);
  if (broken) return null;
  const fitted: React.CSSProperties = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "contain",
  };
  return (
    <>
      <div
        style={{
          ...box({ ...at, top: at.top - LABEL_HEIGHT, height: LABEL_HEIGHT }),
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: "30px",
          fontWeight: 700,
          color: "#1b2a45",
          textShadow: "0 0 6px #ffffff, 0 0 12px #ffffff",
        }}
      >
        Sponsored By
      </div>
      <div data-testid="banner" style={box(at)}>
        {banner.video ? (
          <video
            src={banner.url}
            aria-label="Sponsor banner"
            muted
            autoPlay
            loop
            playsInline
            style={fitted}
            onPlaying={onDrawn}
            onError={() => setBroken(true)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={banner.url}
            alt="Sponsor banner"
            style={fitted}
            onLoad={onDrawn}
            onError={() => setBroken(true)}
          />
        )}
      </div>
    </>
  );
}
