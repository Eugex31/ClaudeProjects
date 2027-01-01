import { cn } from "@/lib/utils";

export interface PlaysByDayDatum {
  date: string;
  plays: number;
}

const CHART_HEIGHT = 100;
const BAR_WIDTH = 12;
const BAR_GAP = 2;

/**
 * Hand-rolled bar chart of plays per UTC day. Pure: it takes the already
 * zero-filled `byDay` series and renders a static `<svg>` with one `<rect>` per
 * day, each carrying a `<title>` for a native hover tooltip. Bar heights scale
 * to the busiest day in the range (floored at 1 so a single play still shows).
 * Up to three date labels sit under the axis: first, middle, last. They are page
 * text, not part of the drawing, which is stretched to the page's width. When nothing
 * played in the range it renders a short line of text instead.
 */
export function PlaysByDayChart({ byDay }: { byDay: PlaysByDayDatum[] }) {
  const plays = byDay.map((d) => d.plays);
  const hasPlays = plays.some((p) => p > 0);

  if (!hasPlays) {
    return <p className="text-sm text-body">No plays in this range.</p>;
  }

  const maxPlays = Math.max(...plays, 1);
  const days = byDay.length;
  const width = Math.max(days * BAR_WIDTH, BAR_WIDTH);

  const labelIndices =
    days >= 2
      ? Array.from(new Set([0, Math.floor((days - 1) / 2), days - 1]))
      : [0];

  return (
    <div>
      <svg
        role="img"
        aria-label="Plays per day"
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-28 w-full overflow-visible text-ink"
      >
        <line
          x1={0}
          y1={CHART_HEIGHT}
          x2={width}
          y2={CHART_HEIGHT}
          stroke="currentColor"
          strokeOpacity={0.25}
          vectorEffect="non-scaling-stroke"
        />
        {byDay.map((d, i) => {
          const height = (d.plays / maxPlays) * CHART_HEIGHT;
          return (
            <rect
              key={d.date}
              x={i * BAR_WIDTH}
              y={CHART_HEIGHT - height}
              width={BAR_WIDTH - BAR_GAP}
              height={height}
              fill="currentColor"
            >
              <title>{`${d.date}: ${d.plays} plays`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="relative mt-1 h-4 text-xs text-body tabular-nums">
        {labelIndices.map((i) => {
          const isFirst = i === 0;
          const isLast = i === days - 1;
          return (
            <span
              key={byDay[i].date}
              className={cn(
                "absolute top-0 whitespace-nowrap",
                isFirst ? "left-0" : isLast ? "right-0" : "-translate-x-1/2",
              )}
              style={isFirst || isLast ? undefined : { left: `${((i + 0.5) / days) * 100}%` }}
            >
              {byDay[i].date}
            </span>
          );
        })}
      </div>
    </div>
  );
}
