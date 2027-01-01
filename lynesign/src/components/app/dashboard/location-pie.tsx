const OTHER = "var(--ls-chart-other)";
const COLORS = [1, 2, 3, 4].map((slot) => `var(--ls-chart-${slot})`);
const CENTER = 50;

/** A point on the circle, `share` of the way round it from the top. */
function point(share: number): string {
  const angle = share * 2 * Math.PI - Math.PI / 2;
  const x = CENTER + CENTER * Math.cos(angle);
  const y = CENTER + CENTER * Math.sin(angle);
  return `${x.toFixed(2)} ${y.toFixed(2)}`;
}

/**
 * The day's plays by location. The table beside the pie names every slice with
 * its numbers, so nothing is told by color alone.
 */
export function LocationPie({ byLocation }: { byLocation: { name: string; plays: number }[] }) {
  const total = byLocation.reduce((sum, place) => sum + place.plays, 0);
  const slices = byLocation.map((place, index) => {
    const share = place.plays / total;
    const before =
      byLocation.slice(0, index).reduce((sum, earlier) => sum + earlier.plays, 0) / total;
    return {
      ...place,
      // Two locations can share a name.
      key: `${index}-${place.name}`,
      color: index < COLORS.length ? COLORS[index] : OTHER,
      percent: `${Math.round(share * 100)}%`,
      path: `M ${CENTER} ${CENTER} L ${point(before)} A ${CENTER} ${CENTER} 0 ${share > 0.5 ? 1 : 0} 1 ${point(before + share)} Z`,
    };
  });

  return (
    <div className="flex flex-wrap items-center gap-8">
      <svg viewBox="0 0 100 100" className="size-44 shrink-0" aria-hidden="true">
        {slices.map((slice) => {
          const label = `${slice.name}: ${slice.plays.toLocaleString("en-US")} plays, ${slice.percent}`;
          // An arc that ends where it starts draws nothing.
          return slices.length === 1 ? (
            <circle key={slice.key} cx={CENTER} cy={CENTER} r={CENTER} style={{ fill: slice.color }}>
              <title>{label}</title>
            </circle>
          ) : (
            <path
              key={slice.key}
              d={slice.path}
              style={{ fill: slice.color, stroke: "var(--ls-surface)" }}
              strokeWidth={1.2}
              className="hover:opacity-80"
            >
              <title>{label}</title>
            </path>
          );
        })}
      </svg>
      <table className="text-sm text-ink">
        <tbody>
          {slices.map((slice) => (
            <tr key={slice.key}>
              <td className="py-1 pr-2">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 rounded-sm"
                  style={{ background: slice.color }}
                />
              </td>
              <td className="py-1 pr-6">{slice.name}</td>
              <td className="py-1 pr-4 text-right tabular-nums">
                {slice.plays.toLocaleString("en-US")}
              </td>
              <td className="py-1 text-right text-body tabular-nums">{slice.percent}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
