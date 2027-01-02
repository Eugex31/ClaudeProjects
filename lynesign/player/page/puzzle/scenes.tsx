// The pictures of the puzzles, drawn by us: a background, where the character
// stands, and the things that can differ. Each of those says how it is drawn on
// the left and on the right, where nothing means it is not there, and where the
// circle goes that shows it.

import * as React from "react";

import { LINE } from "./character";

export const WIDTH = 310;
export const HEIGHT = 200;

export type Spot = {
  id: string;
  /** The circle over it. */
  x: number;
  y: number;
  r: number;
  left: React.ReactNode;
  right: React.ReactNode;
};

export type SceneName = "park" | "beach" | "space";

export type Scene = { name: SceneName; background: React.ReactNode; spots: Spot[] };

/** Where the character stands: its box of 100 by 140, moved and made smaller. */
export const HERO_AT = "translate(115 78) scale(0.8)";

const outline = { stroke: LINE, strokeWidth: 2, strokeLinejoin: "round" } as const;

type Circle = [x: number, y: number, r: number];

const spot = (
  id: string,
  [x, y, r]: Circle,
  left: React.ReactNode,
  right: React.ReactNode,
): Spot => ({ id, x, y, r, left, right });

/** Something on the left that the right lacks. */
const gone = (id: string, circle: Circle, thing: React.ReactNode) => spot(id, circle, thing, null);
/** Something only the right has. */
const added = (id: string, circle: Circle, thing: React.ReactNode) => spot(id, circle, null, thing);
/** The same thing in another color. */
const recolored = (
  id: string,
  circle: Circle,
  draw: (color: string) => React.ReactNode,
  left: string,
  right: string,
) => spot(id, circle, draw(left), draw(right));

const cloud = (x: number, y: number) => (
  <g fill="#ffffff">
    <circle cx={x - 14} cy={y + 4} r="12" />
    <circle cx={x + 2} cy={y - 3} r="17" />
    <circle cx={x + 18} cy={y + 5} r="11" />
    <rect x={x - 14} y={y + 4} width="32" height="12" />
  </g>
);

const sun = (x: number, y: number, r: number) => (
  <circle cx={x} cy={y} r={r} fill="#ffd23f" {...outline} />
);

const bird = (x: number, y: number) => (
  <path
    d={`M${x - 18} ${y + 3}q9 -12 18 0q9 -12 18 0`}
    fill="none"
    stroke={LINE}
    strokeWidth="3"
    strokeLinecap="round"
  />
);

const star = (x: number, y: number, r: number, color = "#ffd23f") => (
  <path
    d={`M${x} ${y - r}L${x + r * 0.29} ${y - r * 0.4}L${x + r * 0.95} ${y - r * 0.31}L${x + r * 0.47} ${y + r * 0.15}L${x + r * 0.59} ${y + r * 0.81}L${x} ${y + r * 0.5}L${x - r * 0.59} ${y + r * 0.81}L${x - r * 0.47} ${y + r * 0.15}L${x - r * 0.95} ${y - r * 0.31}L${x - r * 0.29} ${y - r * 0.4}Z`}
    fill={color}
    stroke={LINE}
    strokeWidth="1.5"
    strokeLinejoin="round"
  />
);

// What the character wears, whichever scene it is in.
const hat = added(
  "hat",
  [155, 86, 20],
  <g fill="#7b4fc9" {...outline}>
    <path d="M143 95L155 72L167 95Z" />
    <circle cx="155" cy="72" r="4" fill="#ffd23f" />
  </g>,
);
const bowTie = recolored(
  "bow-tie",
  [155, 147, 15],
  (color) => (
    <g fill={color} {...outline}>
      <path d="M155 147L143 140V154ZM155 147L167 140V154Z" />
      <circle cx="155" cy="147" r="3.5" />
    </g>
  ),
  "#e5383b",
  "#2f6fd6",
);

const flower = (color: string) => (
  <g>
    <path d="M262 168v18" stroke="#3b6d11" strokeWidth="3" />
    <g fill={color} stroke={LINE} strokeWidth="1.2">
      {[
        [262, 160],
        [270, 168],
        [262, 176],
        [254, 168],
      ].map(([x, y]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r="6" />
      ))}
    </g>
    <circle cx="262" cy="168" r="4" fill="#ffd23f" />
  </g>
);

const park: Scene = {
  name: "park",
  background: (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="#bfe6fb" />
      <path d="M0 150Q80 122 165 148T310 140V200H0Z" fill="#7cc95b" {...outline} />
      <rect x="38" y="98" width="17" height="66" fill="#9a6233" {...outline} />
      <circle cx="46" cy="86" r="36" fill="#3f9e4d" {...outline} />
      <circle cx="58" cy="100" r="6" fill="#e5383b" stroke={LINE} strokeWidth="1.5" />
      {/* The string the character holds the balloon by. */}
      <path d="M179 161Q228 140 250 104" fill="none" stroke={LINE} strokeWidth="1.5" />
    </>
  ),
  spots: [
    gone("apple", [34, 74, 14], <circle cx="34" cy="74" r="7" fill="#e5383b" {...outline} />),
    gone("bird", [122, 36, 23], bird(122, 38)),
    recolored(
      "balloon",
      [250, 76, 32],
      (color) => (
        <g>
          <ellipse cx="250" cy="76" rx="22" ry="27" fill={color} {...outline} />
          <ellipse cx="242" cy="66" rx="5" ry="8" fill="#ffffff" />
        </g>
      ),
      "#e5383b",
      "#8e5bd6",
    ),
    gone("cloud", [72, 30, 30], cloud(70, 28)),
    spot("sun", [280, 32, 26], sun(280, 32, 21), sun(280, 32, 11)),
    recolored("flower", [262, 168, 16], flower, "#ffffff", "#f08bb0"),
    added(
      "butterfly",
      [216, 130, 17],
      <g fill="#f08bb0" {...outline}>
        <ellipse cx="209" cy="126" rx="7" ry="9" />
        <ellipse cx="223" cy="126" rx="7" ry="9" />
        <ellipse cx="216" cy="130" rx="2.5" ry="10" fill={LINE} />
      </g>,
    ),
    gone(
      "mushroom",
      [88, 172, 16],
      <g {...outline}>
        <rect x="83" y="170" width="10" height="13" fill="#ffe2bd" />
        <path d="M74 172q14 -22 28 0z" fill="#e5383b" />
      </g>,
    ),
    hat,
    bowTie,
  ],
};

const beach: Scene = {
  name: "beach",
  background: (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="#bfe6fb" />
      <rect y="98" width={WIDTH} height="56" fill="#3aa6d0" />
      <path d="M0 140Q78 132 155 142T310 138V200H0Z" fill="#f2d79a" {...outline} />
    </>
  ),
  spots: [
    recolored(
      "sail",
      [62, 96, 26],
      (color) => (
        <g {...outline}>
          <path d="M62 74V112" />
          <path d="M65 76L85 106H65Z" fill={color} />
          <path d="M38 110h50l-8 10H46Z" fill="#9a6233" />
        </g>
      ),
      "#ffffff",
      "#e5383b",
    ),
    gone("starfish", [58, 174, 17], star(58, 174, 14, "#f79b34")),
    recolored(
      "ball",
      [250, 170, 21],
      (color) => (
        <g {...outline}>
          <circle cx="250" cy="170" r="16" fill="#ffffff" />
          <path d="M250 154q-16 16 0 32q16 -16 0 -32Z" fill={color} />
        </g>
      ),
      "#e5383b",
      "#3b9e4d",
    ),
    recolored(
      "umbrella",
      [258, 96, 34],
      (color) => (
        <g {...outline}>
          <path d="M258 90V152" />
          <path d="M228 104q30 -44 60 0z" fill={color} />
        </g>
      ),
      "#e5383b",
      "#ffd23f",
    ),
    gone(
      "crab",
      [104, 170, 18],
      <g {...outline}>
        <path d="M92 174l-6 8M98 176l-3 8M116 174l6 8M110 176l3 8" fill="none" />
        <circle cx="91" cy="162" r="5" fill="#e5383b" />
        <circle cx="117" cy="162" r="5" fill="#e5383b" />
        <ellipse cx="104" cy="171" rx="13" ry="8" fill="#e5383b" />
      </g>,
    ),
    added("cloud", [150, 30, 30], cloud(148, 28)),
    gone("gull", [96, 52, 22], bird(96, 54)),
    spot("sun", [34, 32, 26], sun(34, 32, 21), sun(34, 32, 11)),
    added("fin", [212, 114, 17], <path d="M200 124q6 -22 22 -24q-6 12 2 24z" fill="#7f8692" {...outline} />),
    hat,
    bowTie,
  ],
};

const porthole = (color: string) => <circle cx="255" cy="72" r="9" fill={color} {...outline} />;

const space: Scene = {
  name: "space",
  background: (
    <>
      <rect width={WIDTH} height={HEIGHT} fill="#232a5c" />
      <g fill="#ffffff">
        {[
          [20, 104],
          [96, 20],
          [110, 82],
          [170, 48],
          [222, 22],
          [224, 92],
          [296, 112],
          [22, 14],
        ].map(([x, y]) => (
          <circle key={`${x} ${y}`} cx={x} cy={y} r="1.8" />
        ))}
      </g>
      <path d="M0 154Q80 132 155 152T310 146V200H0Z" fill="#b9bccb" {...outline} />
      {/* The rocket, and the pole of the flag. */}
      <g {...outline}>
        <path d="M240 112l-12 16v-26ZM270 112l12 16v-26Z" fill="#e5383b" />
        <path d="M240 114V70q2 -22 15 -30q13 8 15 30v44Z" fill="#e8ecf4" />
        <path d="M60 172V118" />
      </g>
    </>
  ),
  spots: [
    spot(
      "planet",
      [56, 48, 34],
      <g {...outline}>
        <circle cx="56" cy="48" r="19" fill="#f79b34" />
        <ellipse cx="56" cy="50" rx="32" ry="8" fill="none" stroke="#ffd23f" strokeWidth="3" />
      </g>,
      <circle cx="56" cy="48" r="19" fill="#f79b34" {...outline} />,
    ),
    recolored("porthole", [255, 72, 15], porthole, "#3aa6d0", "#f08bb0"),
    gone(
      "flame",
      [255, 128, 18],
      <path d="M244 115q2 16 11 28q9 -12 11 -28z" fill="#ffb020" {...outline} />,
    ),
    recolored(
      "flag",
      [74, 128, 21],
      (color) => <path d="M60 118h30l-7 10l7 10H60Z" fill={color} {...outline} />,
      "#e5383b",
      "#3b9e4d",
    ),
    added("star", [134, 36, 17], star(134, 36, 13)),
    gone(
      "crater",
      [252, 174, 23],
      <ellipse cx="252" cy="174" rx="19" ry="9" fill="#8f93a6" {...outline} />,
    ),
    gone(
      "alien",
      [108, 165, 21],
      <g {...outline}>
        <path d="M100 150l-4 -8M116 150l4 -8" />
        <ellipse cx="108" cy="165" rx="14" ry="15" fill="#6cc04a" />
        <circle cx="108" cy="161" r="6" fill="#ffffff" />
        <circle cx="108" cy="162" r="2.5" fill={LINE} />
      </g>,
    ),
    added(
      "comet",
      [198, 30, 24],
      <g {...outline}>
        <path d="M200 26L176 16L196 34L178 40L202 40Z" fill="#ffb020" />
        <circle cx="205" cy="34" r="9" fill="#ffd23f" />
      </g>,
    ),
    spot(
      "moon",
      [284, 28, 24],
      <circle cx="284" cy="28" r="19" fill="#eef0d8" {...outline} />,
      <circle cx="284" cy="28" r="10" fill="#eef0d8" {...outline} />,
    ),
    hat,
    bowTie,
  ],
};

export const SCENES: Scene[] = [park, beach, space];
