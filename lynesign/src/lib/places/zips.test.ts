import { describe, expect, it } from "vitest";

import { lookupZip } from "./zips";

describe("lookupZip", () => {
  it("gives the centre and time zone of a ZIP code", () => {
    const houston = lookupZip("77036");
    expect(houston?.timeZone).toBe("America/Chicago");
    expect(houston?.latitude).toBeCloseTo(29.7, 1);
    expect(houston?.longitude).toBeCloseTo(-95.54, 1);
  });

  it("knows zones that differ across the country", () => {
    expect(lookupZip("10013")?.timeZone).toBe("America/New_York");
    expect(lookupZip("85004")?.timeZone).toBe("America/Phoenix");
    expect(lookupZip("96813")?.timeZone).toBe("Pacific/Honolulu");
    expect(lookupZip("00601")?.timeZone).toBe("America/Puerto_Rico");
  });

  it("accepts ZIP+4 and spaces around it", () => {
    expect(lookupZip(" 77036-1234 ")).toEqual(lookupZip("77036"));
  });

  it.each(["", "7703", "770361", "ABCDE", "00000", "__proto__"])("answers null for %j", (zip) => {
    expect(lookupZip(zip)).toBeNull();
  });
});
