// The weather card of a break, read from across a room: a heading, a card for
// each of four days and the sponsor's banner. An upright screen stacks the cards
// two by two. The drawings come with the page: the screen can be offline.

import * as React from "react";

import type { WeatherIcon, WeatherView } from "../../src/lib/weather/types";
import { box, CardStage, type Banner } from "./card-stage";

const HIGH = "#b5593c";
const LOW = "#4a7fd4";

/** Where each part goes, on the stage of each way up. */
const LAYOUTS = {
  landscape: {
    columns: 4,
    heading: { left: 700, top: 30, width: 520, height: 320 },
    days: { left: 150, top: 372, width: 1620, height: 348 },
  },
  portrait: {
    columns: 2,
    heading: { left: 215, top: 90, width: 650, height: 400 },
    days: { left: 60, top: 540, width: 960, height: 900 },
  },
};

export function WeatherCard({
  weather,
  banner,
  onBannerDrawn,
}: {
  weather: WeatherView;
  /** Null for a break with no sponsor. */
  banner: Banner | null;
  onBannerDrawn: () => void;
}): React.JSX.Element {
  return (
    <CardStage name="weather" banner={banner} onBannerDrawn={onBannerDrawn}>
      {(way) => {
        const layout = LAYOUTS[way];
        return (
          <>
            <div style={box(layout.heading)}>
              <Heading />
            </div>

            <ul
              style={{
                ...box(layout.days),
                display: "grid",
                gridTemplateColumns: `repeat(${layout.columns}, 1fr)`,
                gridAutoRows: "minmax(0, 1fr)",
                gap: "30px",
                margin: 0,
                padding: 0,
                listStyle: "none",
              }}
            >
              {weather.days.map((day) => (
                <Day key={day.label} day={day} unit={weather.unit} />
              ))}
            </ul>
          </>
        );
      }}
    </CardStage>
  );
}

function Day({ day, unit }: { day: WeatherView["days"][number]; unit: WeatherView["unit"] }) {
  const { label, high, low, icon, condition } = day;
  return (
    <li
      style={{
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "10px",
        padding: "10px 16px",
        overflow: "hidden",
        borderRadius: "14px",
        backgroundColor: "#ffffff",
        boxShadow: "0 10px 24px rgba(20, 30, 50, 0.22)",
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: "52px", fontWeight: 700 }}>{label}</div>
      <Icon kind={icon} />
      <div style={{ fontSize: "54px", fontWeight: 700, whiteSpace: "nowrap" }}>
        {high !== null && (
          <span style={{ color: HIGH }}>
            {high}°{unit}
          </span>
        )}
        {high !== null && low !== null && " / "}
        {low !== null && (
          <span style={{ color: LOW }}>
            {low}°{unit}
          </span>
        )}
      </div>
      <div
        style={{
          display: "-webkit-box",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: 2,
          overflow: "hidden",
          fontSize: "28px",
          fontWeight: 700,
        }}
      >
        {condition}
      </div>
    </li>
  );
}

const CLOUD_GREY = "#a9aeb8";

/** "Your Local Forecast", with the sun behind a cloud. Its words keep their width in any font. */
function Heading() {
  return (
    <svg
      viewBox="0 0 520 320"
      role="img"
      aria-label="Your local forecast"
      width="100%"
      height="100%"
    >
      <g stroke="#e0a526" strokeWidth="9" strokeLinecap="round">
        <path d="M215 88V20M215 88L156 40M215 88L147 84M215 88L160 128M215 88L274 40M215 88L251 22M215 88L179 24" />
      </g>
      <circle cx="215" cy="88" r="52" fill="#f3d24b" />
      <g fill={CLOUD_GREY}>
        <circle cx="262" cy="130" r="38" />
        <circle cx="314" cy="103" r="56" />
        <circle cx="365" cy="138" r="32" />
        <rect x="224" y="122" width="173" height="48" rx="24" />
      </g>
      <text
        x="260"
        y="220"
        textAnchor="middle"
        textLength="480"
        lengthAdjust="spacingAndGlyphs"
        fontSize="80"
        fontWeight="900"
        fill="#2c2a6b"
        stroke="#ffffff"
        strokeWidth="10"
        paintOrder="stroke"
      >
        YOUR LOCAL
      </text>
      <rect x="8" y="236" width="504" height="62" rx="31" fill="#73222a" />
      <text
        x="260"
        y="281"
        textAnchor="middle"
        textLength="350"
        lengthAdjust="spacing"
        fontSize="40"
        fill="#ffffff"
      >
        FORECAST
      </text>
    </svg>
  );
}

const SUN = "#f4c23c";
const CLOUD = "M7 19a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 11a4 4 0 0 1-.5 8z";
/** The same cloud, moved up to leave room for what falls from it. */
const HIGH_CLOUD = "M7 15a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 7a4 4 0 0 1-.5 8z";

const cloud = (d: string) => <path d={d} fill="#c3c8d1" stroke="#7f8692" strokeWidth="0.8" />;

const SHAPES: Record<WeatherIcon, React.ReactNode> = {
  sun: (
    <>
      <circle cx="12" cy="12" r="5" fill={SUN} />
      <path
        d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"
        stroke="#e89a1c"
        strokeWidth="1.8"
      />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="#8d9ac2" />,
  partly: (
    <>
      <circle cx="9" cy="9" r="5" fill={SUN} />
      <path
        d="M9 1v1.8M1 9h1.8M3.3 3.3l1.3 1.3M14.7 3.3l-1.3 1.3M3.3 14.7l1.3-1.3"
        stroke="#e89a1c"
        strokeWidth="1.6"
      />
      {cloud("M9 21a4 4 0 0 1-.3-8 5.5 5.5 0 0 1 10.4 1A3.5 3.5 0 0 1 18.5 21z")}
    </>
  ),
  cloud: cloud(CLOUD),
  rain: (
    <>
      {cloud(HIGH_CLOUD)}
      <path d="M8 18l-1 3M12.5 18l-1 3M17 18l-1 3" stroke={LOW} strokeWidth="1.8" />
    </>
  ),
  storm: (
    <>
      {cloud(HIGH_CLOUD)}
      <path d="M13.5 13l-4 6h3l-2 4.5 5.5-7h-3l2-3.5z" fill={SUN} stroke="#c9860e" strokeWidth="0.6" />
    </>
  ),
  snow: (
    <>
      {cloud(HIGH_CLOUD)}
      <path d="M8 18.5h.01M12 18.5h.01M16 18.5h.01M10 21.5h.01M14 21.5h.01" stroke={LOW} strokeWidth="2.5" />
    </>
  ),
  fog: <path d="M4 7h13M7 11h14M3 15h13M8 19h12" stroke="#8c93a0" strokeWidth="2" />,
};

/** LyneSign's own drawings. */
function Icon({ kind }: { kind: WeatherIcon }) {
  return (
    <svg
      viewBox="0 0 24 24"
      data-icon={kind}
      aria-hidden="true"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ width: "116px", height: "116px", flexShrink: 0 }}
    >
      {SHAPES[kind] ?? SHAPES.cloud}
    </svg>
  );
}
