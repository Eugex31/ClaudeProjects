import { describe, expect, it } from "vitest";

import { toneOf } from "./types";

describe("toneOf", () => {
  it.each([
    [0, 0, "empty"],
    [3, 0, "all"],
    [0, 2, "none"],
    [3, 1, "most"],
    [1, 1, "some"],
    [1, 3, "some"],
  ])("colours %i online and %i offline as %s", (online, offline, tone) => {
    expect(toneOf(online, offline)).toBe(tone);
  });
});
