// The puzzle card of a break: two pictures, the seconds left and, once it is
// time, a circle around each thing that differs. An upright screen has one
// picture above the other.

import * as React from "react";

import { box, CardStage, type Banner, type Way } from "./card-stage";
import { Character } from "./puzzle/character";
import type { Puzzle } from "./puzzle/make";
import { HEIGHT, HERO_AT, SCENES, WIDTH, type Scene } from "./puzzle/scenes";

const LAYOUTS = {
  landscape: {
    heading: { left: 360, top: 26, width: 1200, height: 130 },
    countdown: { left: 1650, top: 30, width: 120, height: 120 },
    left: { left: 150, top: 190, width: 795, height: 513 },
    right: { left: 975, top: 190, width: 795, height: 513 },
  },
  portrait: {
    heading: { left: 40, top: 70, width: 860, height: 120 },
    countdown: { left: 925, top: 70, width: 120, height: 120 },
    left: { left: 60, top: 205, width: 960, height: 619 },
    right: { left: 60, top: 845, width: 960, height: 619 },
  },
} satisfies Record<Way, object>;

// The circles come one by one.
const POP = `@keyframes puzzle-pop { from { opacity: 0; transform: scale(2) } to { opacity: 1; transform: scale(1) } }`;

export function PuzzleCard({
  puzzle,
  seconds,
  revealed,
  banner,
  onBannerDrawn,
}: {
  puzzle: Puzzle;
  /** How long the break lasts. */
  seconds: number;
  /** Whether the differences are circled. */
  revealed: boolean;
  banner: Banner | null;
  onBannerDrawn: () => void;
}): React.JSX.Element {
  const scene = SCENES.find(({ name }) => name === puzzle.scene)!;

  return (
    <CardStage name="puzzle" banner={banner} onBannerDrawn={onBannerDrawn}>
      {(way) => {
        const layout = LAYOUTS[way];
        return (
          <>
            <div style={box(layout.heading)}>
              <Heading />
            </div>
            <div style={box(layout.countdown)}>
              <Countdown seconds={seconds} />
            </div>
            {(["left", "right"] as const).map((side) => (
              <div
                key={side}
                style={{
                  ...box(layout[side]),
                  overflow: "hidden",
                  borderRadius: "18px",
                  boxShadow: "0 10px 24px rgba(20, 30, 50, 0.3)",
                }}
              >
                <Picture side={side} scene={scene} puzzle={puzzle} revealed={revealed} />
              </div>
            ))}
          </>
        );
      }}
    </CardStage>
  );
}

function Picture({
  side,
  scene,
  puzzle,
  revealed,
}: {
  side: "left" | "right";
  scene: Scene;
  puzzle: Puzzle;
  revealed: boolean;
}) {
  const differs = (id: string) => side === "right" && puzzle.differences.includes(id);
  return (
    <svg
      data-testid={`picture-${side}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid slice"
      width="100%"
      height="100%"
    >
      {scene.background}
      <g transform={HERO_AT}>
        <Character kind={puzzle.hero} />
      </g>
      {scene.spots.map((spot) => (
        <g key={spot.id} data-spot={spot.id}>
          {differs(spot.id) ? spot.right : spot.left}
        </g>
      ))}
      {side === "right" &&
        revealed &&
        puzzle.differences.map((id, i) => {
          const { x, y, r } = scene.spots.find((spot) => spot.id === id)!;
          return (
            <circle
              key={id}
              data-testid="answer"
              data-spot={id}
              cx={x}
              cy={y}
              r={r}
              fill="none"
              stroke="#e5383b"
              strokeWidth="4"
              style={{
                transformOrigin: `${x}px ${y}px`,
                animation: `puzzle-pop 500ms ${i * 400}ms both`,
              }}
            />
          );
        })}
      {side === "right" && revealed && <style>{POP}</style>}
    </svg>
  );
}

function Countdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = React.useState(seconds);
  React.useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);

  return (
    <div
      data-testid="countdown"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        height: "100%",
        borderRadius: "50%",
        backgroundColor: "#1b2a45",
        color: "#ffffff",
        fontSize: "58px",
        fontWeight: 800,
      }}
    >
      {left}
    </div>
  );
}

/** Its words keep their width in any font. */
function Heading() {
  return (
    <svg
      viewBox="0 0 1200 130"
      role="img"
      aria-label="Spot the 3 differences"
      width="100%"
      height="100%"
    >
      <text
        x="600"
        y="102"
        textAnchor="middle"
        textLength="1150"
        lengthAdjust="spacingAndGlyphs"
        fontSize="96"
        fontWeight="900"
        fill="#2c2a6b"
        stroke="#ffffff"
        strokeWidth="14"
        paintOrder="stroke"
      >
        SPOT THE{" "}
        <tspan fill="#c4302b" fontSize="120">
          3
        </tspan>{" "}
        DIFFERENCES
      </text>
    </svg>
  );
}
