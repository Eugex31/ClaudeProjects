// The weather card of a break, read from across a room. Sized by the window, so
// it looks the same on any TV, and a portrait screen stacks the same parts. It
// downloads no fonts or pictures but the sponsor's logo from the card: the screen
// can be offline.

import * as React from "react";

import type { WeatherIcon, WeatherView } from "../../src/lib/weather/types";
import { useWindowSize } from "./use-window-size";

const NAVY_DARK = "#16223a";
const NAVY = "#1b2a45";
const TAN = "#d9a468";
const WHITE = "#ffffff";
/** For the small print: the brand's light text on navy. */
const SOFT = "#c7cdd9";

export function WeatherCard({
  weather,
  logoUrl,
  onLogoDrawn,
}: {
  weather: WeatherView;
  /** Null for a break with no sponsor. */
  logoUrl: string | null;
  onLogoDrawn: () => void;
}): React.JSX.Element {
  const size = useWindowSize();
  const portrait = size.height > size.width;
  // Side by side, the middle row must fit a 4:3 screen's width too.
  const fit = (vmin: number, vw: number) =>
    portrait ? `${vmin}vmin` : `min(${vmin}vmin, ${vw}vw)`;

  const { now, today, place, unit } = weather;
  const words = place.split(" ");
  const accent = words.pop();
  const sponsor = logoUrl && <Sponsor url={logoUrl} onDrawn={onLogoDrawn} />;

  return (
    <div
      data-testid="weather-card"
      data-layout={portrait ? "portrait" : "landscape"}
      style={{
        position: "absolute",
        inset: 0,
        boxSizing: "border-box",
        padding: "6vmin",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        gap: "2vmin",
        overflow: "hidden",
        backgroundColor: NAVY_DARK,
        color: WHITE,
        fontFamily: "'Poppins', 'Montserrat', sans-serif",
        lineHeight: 1.15,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: portrait ? "center" : "space-between",
          gap: "4vmin",
          minHeight: "12vmin",
        }}
      >
        <div
          style={{
            ...lines(2),
            minWidth: 0,
            textAlign: portrait ? "center" : "left",
            fontSize: "7.5vmin",
            fontWeight: 700,
          }}
        >
          {words.length > 0 && `${words.join(" ")} `}
          <span style={{ color: TAN }}>{accent}</span>
        </div>
        {!portrait && sponsor}
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: portrait ? "column" : "row",
          alignItems: "center",
          justifyContent: "center",
          gap: portrait ? "2vmin" : "min(5vmin, 3vw)",
          textAlign: portrait ? "center" : "left",
        }}
      >
        <Icon kind={now.icon} size={portrait ? "28vmin" : fit(22, 12.4)} />
        <div style={{ fontSize: fit(23, 13), fontWeight: 700, lineHeight: 1, whiteSpace: "nowrap" }}>
          {now.temperature}°{unit}
        </div>
        <div style={{ minWidth: 0, maxWidth: portrait ? "100%" : "60vmin" }}>
          <div style={{ ...lines(3), fontSize: fit(5.5, 3.6) }}>{now.condition}</div>
          <Today {...today} size={fit(7, 4.4)} />
        </div>
      </div>

      <Columns>
        {/* By place: "1 AM" comes twice on the night the clocks go back. */}
        {weather.hours.map((hour, index) => (
          <Column key={index} label={hour.label}>
            <div style={{ fontSize: "6vmin", fontWeight: 700 }}>{hour.temperature}°</div>
          </Column>
        ))}
      </Columns>

      <Columns>
        {weather.days.map((day) => (
          <Column key={day.label} label={day.label}>
            <Icon kind={day.icon} size="8vmin" />
            {day.high !== null && (
              <div style={{ fontSize: "5.5vmin", fontWeight: 700 }}>{day.high}°</div>
            )}
          </Column>
        ))}
      </Columns>

      {portrait && (
        <div style={{ display: "flex", justifyContent: "center", minHeight: "12vmin" }}>
          {sponsor}
        </div>
      )}
    </div>
  );
}

/** Text that wraps, and is cut with an ellipsis after this many lines. */
function lines(count: number): React.CSSProperties {
  return {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: count,
    overflow: "hidden",
  };
}

/** Today's high and low. In the evening the forecast has no high left for today. */
function Today({ high, low, size }: WeatherView["today"] & { size: string }) {
  let text: string;
  if (high !== null && low !== null) text = `${high}° / ${low}°`;
  else if (high !== null) text = `High ${high}°`;
  else if (low !== null) text = `Low ${low}°`;
  else return null;
  return (
    <div style={{ color: TAN, fontSize: size, fontWeight: 700, whiteSpace: "nowrap" }}>
      {text}
    </div>
  );
}

/** A logo that cannot be drawn takes its whole line away with it. */
function Sponsor({ url, onDrawn }: { url: string; onDrawn: () => void }) {
  const [broken, setBroken] = React.useState(false);
  if (broken) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "2.5vmin", flexShrink: 0 }}>
      <span style={{ color: SOFT, fontSize: "3.5vmin" }}>Sponsored by</span>
      {/* A white plate, so that a dark logo shows on the navy. */}
      <span
        style={{
          display: "flex",
          padding: "1.5vmin 2vmin",
          borderRadius: "1.5vmin",
          backgroundColor: WHITE,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt="Sponsor logo"
          style={{ display: "block", height: "9vmin", maxWidth: "36vmin", objectFit: "contain" }}
          onLoad={onDrawn}
          onError={() => setBroken(true)}
        />
      </span>
    </div>
  );
}

function Columns({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "grid",
        gridAutoFlow: "column",
        gridAutoColumns: "1fr",
        padding: "2vmin 0",
        borderRadius: "2vmin",
        backgroundColor: NAVY,
      }}
    >
      {children}
    </div>
  );
}

function Column({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "1vmin" }}>
      <div style={{ color: SOFT, fontSize: "3.5vmin", whiteSpace: "nowrap" }}>{label}</div>
      {children}
    </div>
  );
}

const CLOUD = "M7 19a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 11a4 4 0 0 1-.5 8z";
/** The same cloud, moved up to leave room for what falls from it. */
const HIGH_CLOUD = "M7 15a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 7a4 4 0 0 1-.5 8z";

const SHAPES: Record<WeatherIcon, React.ReactNode> = {
  sun: (
    <>
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />,
  partly: (
    <>
      <path d="M6.3 10.2a4 4 0 1 1 6.9-3.4M8 1.5V3M1.5 8H3M3.4 3.4l1.1 1.1M12.6 3.4l-1.1 1.1" />
      <path d="M9 21a4 4 0 0 1-.3-8 5.5 5.5 0 0 1 10.4 1A3.5 3.5 0 0 1 18.5 21z" />
    </>
  ),
  cloud: <path d={CLOUD} />,
  rain: (
    <>
      <path d={HIGH_CLOUD} />
      <path d="M8 18l-1 3M12.5 18l-1 3M17 18l-1 3" />
    </>
  ),
  storm: (
    <>
      <path d={HIGH_CLOUD} />
      <path d="M13 15l-3 4h4l-3 4" />
    </>
  ),
  snow: (
    <>
      <path d={HIGH_CLOUD} />
      <path d="M8 18.5h.01M12 18.5h.01M16 18.5h.01M10 21.5h.01M14 21.5h.01" strokeWidth="2.5" />
    </>
  ),
  fog: <path d="M4 7h13M7 11h14M3 15h13M8 19h12" />,
};

/** LyneSign's own line drawings. */
function Icon({ kind, size }: { kind: WeatherIcon; size: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke={TAN}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      {SHAPES[kind] ?? SHAPES.cloud}
    </svg>
  );
}
