import { describe, expect, it } from "vitest";

import { latestDay, reportRange } from "@/lib/analytics/range";

// 8 AM on 2 January in Sydney, 3 PM on 1 January in Chicago.
const now = new Date("2027-01-01T21:00:00Z");

describe("latestDay", () => {
  it("is today wherever it is latest", () => {
    expect(latestDay(["America/Chicago", "Australia/Sydney"], now)).toBe("2027-01-02");
    expect(latestDay(["America/Chicago"], now)).toBe("2027-01-01");
  });

  it("reads a zone that is not one as UTC, and is UTC's day with none", () => {
    const evening = new Date("2027-01-02T03:00:00Z");
    expect(latestDay(["America/Chicago", "Houston"], evening)).toBe("2027-01-02");
    expect(latestDay([], evening)).toBe("2027-01-02");
  });
});

describe("reportRange", () => {
  it("ends today and covers 30 days when nothing is asked for", () => {
    expect(reportRange(null, null, "2027-01-02")).toMatchObject({
      fromDay: "2026-12-04",
      toDay: "2027-01-02",
    });
  });

  it("takes the days asked for, the last one included", () => {
    expect(reportRange("2026-12-01", "2026-12-05", "2027-01-02")).toEqual({
      from: new Date("2026-12-01T00:00:00Z"),
      to: new Date("2026-12-06T00:00:00Z"),
      fromDay: "2026-12-01",
      toDay: "2026-12-05",
    });
  });
});
