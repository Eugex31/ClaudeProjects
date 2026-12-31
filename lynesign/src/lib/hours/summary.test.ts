import { describe, expect, it } from "vitest";

import { hoursSummary } from "@/lib/hours/summary";
import { ALL_DAY, type Day, type Week } from "@/lib/hours/week";

/** Sunday first, as the week is kept. */
const week = (...days: Day[]) => days as Week;
const office: Day = [540, 1020];
const late: Day = [630, 120];

describe("hoursSummary", () => {
  it("is all day with no hours, or every hour of the week", () => {
    expect(hoursSummary(null)).toBe("All day");
    expect(hoursSummary(ALL_DAY)).toBe("All day");
  });

  it("groups days in a row that keep the same hours, from Monday", () => {
    expect(hoursSummary(week(null, office, office, office, office, office, [600, 840]))).toBe(
      "Mon-Fri 9 AM-5 PM, Sat 10 AM-2 PM",
    );
  });

  it("names a day alone, minutes, and hours that run past midnight", () => {
    expect(hoursSummary(week(null, late, null, late, null, null, null))).toBe(
      "Mon 10:30 AM-2 AM, Wed 10:30 AM-2 AM",
    );
  });

  it("says every day, closed, and a day that never closes", () => {
    expect(hoursSummary(week(office, office, office, office, office, office, office))).toBe(
      "Every day 9 AM-5 PM",
    );
    expect(hoursSummary(week(null, null, null, null, null, null, null))).toBe("Closed");
    expect(hoursSummary(week([0, 0], [0, 720], null, null, null, null, null))).toBe(
      "Mon 12 AM-12 PM, Sun all day",
    );
  });
});
