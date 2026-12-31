import { describe, expect, it } from "vitest";

import { shownStatus } from "./status";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const screen = (status: "ONLINE" | "OFFLINE" | "UNPAIRED", secondsAgo: number | null) => ({
  status,
  lastSeenAt: secondsAgo === null ? null : new Date(NOW - secondsAgo * 1000),
  pollIntervalSeconds: 60,
});

describe("shownStatus", () => {
  it.each([
    ["ONLINE", 180, "ONLINE"],
    ["ONLINE", 181, "OFFLINE"],
    ["ONLINE", null, "OFFLINE"],
    ["OFFLINE", 1, "OFFLINE"],
    ["UNPAIRED", null, "UNPAIRED"],
  ] as const)("shows a %s screen last seen %s seconds ago as %s", (status, ago, shown) => {
    expect(shownStatus(screen(status, ago), NOW)).toBe(shown);
  });

  it("shows a screen that reports it is asleep as such, while it still reports", () => {
    const asleep = (secondsAgo: number) => ({ ...screen("ONLINE", secondsAgo), asleep: true });

    expect(shownStatus(asleep(1), NOW)).toBe("ASLEEP");
    expect(shownStatus(asleep(181), NOW)).toBe("OFFLINE");
  });
});
