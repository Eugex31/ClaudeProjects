import { describe, expect, it } from "vitest";

import { ALL_DAY, isOpen, parseWeek, type Week } from "./week";

/** Monday to Saturday 10:00 to 18:00, Tuesday until 22:00, Sunday closed. */
const shop: Week = [
  null,
  [600, 1080],
  [600, 1320],
  [600, 1080],
  [600, 1080],
  [600, 1080],
  [600, 900],
];

// 2027-01-03 is a Sunday. Houston is six hours behind UTC then.
const houston = (day: number, time: string) =>
  new Date(`2027-01-${String(3 + day).padStart(2, "0")}T${time}:00-06:00`);

describe("isOpen", () => {
  it.each([
    [0, "12:00", false],
    [1, "09:59", false],
    [1, "10:00", true],
    [1, "17:59", true],
    [1, "18:00", false],
    [2, "21:00", true],
    [6, "15:00", false],
  ])("day %i at %s is %s", (day, time, open) => {
    expect(isOpen(shop, "America/Chicago", houston(day, time))).toBe(open);
  });

  it("carries a late night into the next day", () => {
    const bar: Week = [null, null, null, null, null, [1080, 120], null];
    const at = (day: number, time: string) => isOpen(bar, "America/Chicago", houston(day, time));

    expect(at(5, "23:30")).toBe(true);
    expect(at(6, "01:59")).toBe(true);
    expect(at(6, "02:00")).toBe(false);
    expect(at(5, "01:00")).toBe(false);
  });

  it("carries Saturday night into Sunday", () => {
    const week: Week = [null, null, null, null, null, null, [1200, 60]];
    expect(isOpen(week, "America/Chicago", houston(7, "00:30"))).toBe(true);
  });

  it("is always open when every day is all day", () => {
    for (const day of [0, 3, 6]) {
      expect(isOpen(ALL_DAY, "America/Chicago", houston(day, "03:00"))).toBe(true);
    }
  });

  it("goes by the location's clock, not the computer's", () => {
    // 10:30 in Houston is 08:30 in Los Angeles.
    expect(isOpen(shop, "America/Los_Angeles", houston(1, "10:30"))).toBe(false);
  });
});

describe("parseWeek", () => {
  it("takes seven days of closed or two times", () => {
    expect(parseWeek(shop)).toEqual(shop);
  });

  it.each([
    ["nothing", null],
    ["six days", shop.slice(1)],
    ["a time past the day", [[0, 1440], null, null, null, null, null, null]],
    ["half a time", [[60], null, null, null, null, null, null]],
    ["a fraction", [[60.5, 90], null, null, null, null, null, null]],
    ["text", "always"],
  ])("refuses %s", (_name, value) => {
    expect(parseWeek(value)).toBeNull();
  });
});
