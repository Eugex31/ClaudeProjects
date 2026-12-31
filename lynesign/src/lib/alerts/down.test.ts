import { describe, expect, it } from "vitest";

import { isDown } from "@/lib/alerts/down";
import type { Week } from "@/lib/hours/week";

/** Thursday 09:00 to 17:00 in Chicago, which is 15:00 to 23:00 UTC that day. */
const WEEK: Week = [null, null, null, null, [540, 1020], null, null];
const HOURS = { timeZone: "America/Chicago", week: WEEK };
const at = (time: string) => new Date(`2026-12-31T${time}:00Z`);
const MINUTE = 60_000;

const down = (lastSeen: string, now: string, hours: typeof HOURS | null = HOURS) =>
  isDown({ lastSeenAt: at(lastSeen), hours }, at(now), 10 * MINUTE);

describe("isDown", () => {
  it("is down after 10 silent minutes, and not before", () => {
    expect(down("18:00", "18:09")).toBe(false);
    expect(down("18:00", "18:10")).toBe(true);
  });

  it("is never down outside the hours", () => {
    expect(down("23:00", "23:30")).toBe(false);
    expect(down("18:00", "23:30")).toBe(false);
  });

  // Unplugged at closing: the night does not count.
  it("is down 10 minutes after opening when it has not come back, not at opening", () => {
    expect(down("02:00", "15:00")).toBe(false);
    expect(down("02:00", "15:09")).toBe(false);
    expect(down("02:00", "15:10")).toBe(true);
  });

  it("counts every hour for a screen with no hours", () => {
    expect(down("02:00", "02:10", null)).toBe(true);
  });

  it("is not down when it has never been heard from", () => {
    expect(isDown({ lastSeenAt: null, hours: null }, at("18:00"), 10 * MINUTE)).toBe(false);
  });

  it("counts silence only from when the watching began", () => {
    const pi = { lastSeenAt: at("02:00"), hours: null };
    expect(isDown(pi, at("18:05"), 10 * MINUTE, at("18:00"))).toBe(false);
    expect(isDown(pi, at("18:10"), 10 * MINUTE, at("18:00"))).toBe(true);
  });
});
