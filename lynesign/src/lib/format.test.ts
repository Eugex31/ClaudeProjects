import { describe, expect, it } from "vitest";

import { formatRam } from "./format";

describe("formatRam", () => {
  // A Pi has a little less than its model says: the firmware keeps some.
  it.each([
    [970_000_000, "1 GB"],
    [1_990_000_000, "2 GB"],
    [3_020_000_000, "3 GB"],
    [3_980_000_000, "4 GB"],
    [8_220_000_000, "8 GB"],
    [16_900_000_000, "16 GB"],
  ])("names the model of %d bytes %s", (bytes, label) => {
    expect(formatRam(bytes)).toBe(label);
  });

  it.each([null, undefined, 0])("does not guess from %s", (bytes) => {
    expect(formatRam(bytes)).toBe("Unknown");
  });
});
