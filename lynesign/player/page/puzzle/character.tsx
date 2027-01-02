// LyneSign's cartoon friends, drawn by us: a cat, a dog, a frog and a robot.
// Each fills a box 100 wide and 140 high, standing on its bottom. Heads and
// hands are in the same places on all of them, so that a hat, a bow tie or a
// balloon fits any.

import * as React from "react";

export const HEROES = ["cat", "dog", "frog", "robot"] as const;
export type Hero = (typeof HEROES)[number];
export type Mood = "happy" | "thinking" | "cheering";

export const LINE = "#1b2a45";

const COLORS: Record<Hero, { body: string; belly: string }> = {
  cat: { body: "#f79b34", belly: "#ffe2bd" },
  dog: { body: "#c98f5a", belly: "#f3dfc4" },
  frog: { body: "#6cc04a", belly: "#dff2c2" },
  robot: { body: "#9fb3c8", belly: "#dde6ee" },
};

/** Where the hands are, for each mood. */
const HANDS: Record<Mood, [number, number][]> = {
  happy: [
    [20, 104],
    [80, 104],
  ],
  thinking: [
    [20, 106],
    [63, 84],
  ],
  cheering: [
    [13, 62],
    [87, 62],
  ],
};

const outline = { stroke: LINE, strokeWidth: 2.5 } as const;

export function Character({
  kind,
  mood = "happy",
}: {
  kind: Hero;
  mood?: Mood;
}): React.JSX.Element {
  const { body, belly } = COLORS[kind];
  return (
    <g data-hero={kind} strokeLinejoin="round" strokeLinecap="round">
      {(kind === "cat" || kind === "dog") && <Tail color={body} />}
      <ellipse cx="36" cy="131" rx="13" ry="7" fill={belly} {...outline} />
      <ellipse cx="64" cy="131" rx="13" ry="7" fill={belly} {...outline} />
      <ellipse cx="50" cy="104" rx="29" ry="28" fill={body} {...outline} />
      <ellipse cx="50" cy="109" rx="17" ry="18" fill={belly} />
      <Ears kind={kind} color={body} />
      {kind === "robot" ? (
        <rect x="20" y="24" width="60" height="56" rx="12" fill={body} {...outline} />
      ) : (
        <circle cx="50" cy="52" r="31" fill={body} {...outline} />
      )}
      <Eyes kind={kind} mood={mood} />
      <Mouth kind={kind} mood={mood} />
      {HANDS[mood].map(([x, y]) => (
        <React.Fragment key={x}>
          {/* An arm from the shoulder, and the hand at its end. */}
          <path d={`M${x < 50 ? 28 : 72} 94 L${x} ${y}`} stroke={LINE} strokeWidth="11" />
          <path d={`M${x < 50 ? 28 : 72} 94 L${x} ${y}`} stroke={body} strokeWidth="6" />
          <circle cx={x} cy={y} r="7" fill={belly} {...outline} />
        </React.Fragment>
      ))}
    </g>
  );
}

function Tail({ color }: { color: string }) {
  const d = "M74 116 Q104 114 94 80";
  return (
    <>
      <path d={d} fill="none" stroke={LINE} strokeWidth="11" />
      <path d={d} fill="none" stroke={color} strokeWidth="6" />
    </>
  );
}

function Ears({ kind, color }: { kind: Hero; color: string }) {
  switch (kind) {
    case "cat":
      return <path d="M22 40L19 10L42 24ZM78 40L81 10L58 24Z" fill={color} {...outline} />;
    case "dog":
      return (
        <g fill="#8a5a34" {...outline}>
          <ellipse cx="18" cy="48" rx="10" ry="22" />
          <ellipse cx="82" cy="48" rx="10" ry="22" />
        </g>
      );
    case "frog":
      return (
        <g fill={color} {...outline}>
          <circle cx="34" cy="28" r="14" />
          <circle cx="66" cy="28" r="14" />
        </g>
      );
    case "robot":
      return (
        <g {...outline}>
          <path d="M50 24V10" />
          <circle cx="50" cy="9" r="5" fill="#e5383b" />
          <rect x="11" y="42" width="9" height="18" rx="3" fill={color} />
          <rect x="80" y="42" width="9" height="18" rx="3" fill={color} />
        </g>
      );
  }
}

function Eyes({ kind, mood }: { kind: Hero; mood: Mood }) {
  // A frog's are up on its bumps.
  const [left, right, y] = kind === "frog" ? [34, 66, 29] : [38, 62, 47];
  if (mood === "cheering") {
    return (
      <path
        d={`M${left - 7} ${y + 2}q7 -10 14 0M${right - 7} ${y + 2}q7 -10 14 0`}
        fill="none"
        stroke={LINE}
        strokeWidth="3.5"
      />
    );
  }
  // Looking up and away while thinking.
  const [dx, dy] = mood === "thinking" ? [3, -4] : [0, 0];
  return (
    <>
      <g fill="#ffffff" stroke={LINE} strokeWidth="2">
        <circle cx={left} cy={y} r="10" />
        <circle cx={right} cy={y} r="10" />
      </g>
      <g fill={LINE}>
        <circle cx={left + 1 + dx} cy={y + 2 + dy} r="4.5" />
        <circle cx={right - 1 + dx} cy={y + 2 + dy} r="4.5" />
      </g>
    </>
  );
}

function Mouth({ kind, mood }: { kind: Hero; mood: Mood }) {
  return (
    <>
      {kind === "cat" && (
        <>
          <path d="M45 60h10l-5 6z" fill="#e86a8a" />
          <path d="M27 61L6 56M27 68L7 71M73 61L94 56M73 68L93 71" stroke={LINE} strokeWidth="1.2" />
        </>
      )}
      {kind === "dog" && <ellipse cx="50" cy="61" rx="6" ry="4.5" fill={LINE} />}
      {kind === "frog" && mood === "happy" ? (
        // Wide, as a frog's is.
        <path d="M30 60q20 18 40 0" fill="none" stroke={LINE} strokeWidth="2.5" />
      ) : mood === "cheering" ? (
        <path d="M39 68q11 16 22 0z" fill="#a32d2d" stroke={LINE} strokeWidth="2" />
      ) : mood === "thinking" ? (
        <path d="M43 72q7 -3 14 0" fill="none" stroke={LINE} strokeWidth="2.5" />
      ) : (
        <path d="M40 69q10 11 20 0" fill="none" stroke={LINE} strokeWidth="2.5" />
      )}
    </>
  );
}
