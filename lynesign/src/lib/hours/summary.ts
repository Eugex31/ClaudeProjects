/** A week's working hours in a few words, for a list of locations. */

import type { Day, Week } from "./week";

const NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

function clock(minute: number): string {
  const hour = Math.floor(minute / 60);
  const rest = minute % 60;
  const time = `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
  return `${time} ${hour < 12 ? "AM" : "PM"}`;
}

/** The same opening and closing time is open round the clock. */
const span = ([open, close]: NonNullable<Day>) =>
  open === close ? "all day" : `${clock(open)}-${clock(close)}`;

/** No hours runs all day. Days in a row with the same hours are named together. */
export function hoursSummary(week: Week | null): string {
  if (!week || week.every((day) => day && day[0] === day[1])) return "All day";

  const runs: { first: number; last: number; hours: string | null }[] = [];
  for (const weekday of MONDAY_FIRST) {
    const day = week[weekday];
    const hours = day ? span(day) : null;
    const run = runs.at(-1);
    if (run && run.hours === hours) run.last = weekday;
    else runs.push({ first: weekday, last: weekday, hours });
  }
  if (runs.length === 1) return runs[0].hours ? `Every day ${runs[0].hours}` : "Closed";

  return runs
    .flatMap(({ first, last, hours }) =>
      hours
        ? `${NAMES[first]}${first === last ? "" : `-${NAMES[last]}`} ${hours}`
        : [],
    )
    .join(", ");
}
