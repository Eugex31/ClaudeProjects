import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { lookupPlace } from "@/lib/places";
import { US_STATES } from "@/lib/places/us-states";
import { buildPlaces } from "../../../scripts/build-places.mjs";

describe("lookupPlace", () => {
  it("finds a city and labels it with its state", () => {
    expect(lookupPlace("Winter Haven", "FL")).toMatchObject({ label: "Winter Haven, FL" });
    expect(lookupPlace("Winter Haven", "FL")!.latitude).toBeCloseTo(28.0, 0);
    expect(lookupPlace("Winter Haven", "FL")!.longitude).toBeCloseTo(-81.7, 0);
  });

  it("ignores case, periods, extra spaces and the spelling of saint", () => {
    expect(lookupPlace("  saint petersburg ", "fl")?.label).toBe("St. Petersburg, FL");
    expect(lookupPlace("ST PETERSBURG", "FL")?.label).toBe("St. Petersburg, FL");
    expect(lookupPlace("winter   haven", " fl ")?.label).toBe("Winter Haven, FL");
  });

  it("does not need accents or a straight apostrophe", () => {
    expect(lookupPlace("Espanola", "NM")?.label).toBe("Española, NM");
    expect(lookupPlace("Coeur d’Alene", "ID")?.label).toBe("Coeur d'Alene, ID");
  });

  it("strips the legal suffix but keeps a City that is part of the name", () => {
    expect(lookupPlace("Juneau", "AK")?.label).toBe("Juneau, AK");
    expect(lookupPlace("Indianapolis", "IN")?.label).toBe("Indianapolis, IN");
    expect(lookupPlace("Carson City", "NV")?.label).toBe("Carson City, NV");
    expect(lookupPlace("Carson", "NV")).toBeNull();
    expect(lookupPlace("Ponce", "PR")?.label).toBe("Ponce, PR");
  });

  it("knows cities the Census files under another name", () => {
    expect(lookupPlace("Nashville", "TN")?.label).toBe("Nashville, TN");
    expect(lookupPlace("Lexington", "KY")?.label).toBe("Lexington, KY");
    expect(lookupPlace("Honolulu", "HI")?.label).toBe("Honolulu, HI");
    expect(lookupPlace("Boise", "ID")?.label).toBe("Boise, ID");
    expect(lookupPlace("Ventura", "CA")?.label).toBe("Ventura, CA");
  });

  /** The straight line distance in km. */
  function km(a: { latitude: number; longitude: number }, latitude: number, longitude: number) {
    const rad = Math.PI / 180;
    const h =
      Math.sin(((latitude - a.latitude) * rad) / 2) ** 2 +
      Math.cos(a.latitude * rad) *
        Math.cos(latitude * rad) *
        Math.sin(((longitude - a.longitude) * rad) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }

  // The Census point of each is far off: offshore, or in empty land the city owns.
  it.each([
    ["San Francisco", "CA", 37.7793, -122.4193],
    ["Anchorage", "AK", 61.2176, -149.8997],
    ["Corpus Christi", "TX", 27.8006, -97.3964],
    ["Galveston", "TX", 29.3013, -94.7977],
    ["Juneau", "AK", 58.3019, -134.4197],
  ])("puts %s, %s within 10 km of downtown", (city, state, latitude, longitude) => {
    expect(km(lookupPlace(city, state)!, latitude, longitude)).toBeLessThan(10);
  });

  it("accepts New York City", () => {
    expect(lookupPlace("New York City", "NY")?.label).toBe("New York, NY");
    expect(lookupPlace("new york city", "ny")?.label).toBe("New York, NY");
    expect(lookupPlace("New York", "NY")?.label).toBe("New York, NY");
    // Only New York is called so.
    expect(lookupPlace("Carson", "NV")).toBeNull();
    expect(lookupPlace("New York City", "FL")).toBeNull();
  });

  it("reads a hyphen as a space", () => {
    expect(lookupPlace("Winston Salem", "NC")?.label).toBe("Winston-Salem, NC");
    expect(lookupPlace("Winston-Salem", "NC")?.label).toBe("Winston-Salem, NC");
    expect(lookupPlace("Winter-Haven", "FL")?.label).toBe("Winter Haven, FL");
  });

  it("reads Ft as Fort and Mt as Mount", () => {
    expect(lookupPlace("Ft Myers", "FL")?.label).toBe("Fort Myers, FL");
    expect(lookupPlace("Ft. Lauderdale", "FL")?.label).toBe("Fort Lauderdale, FL");
    expect(lookupPlace("Fort Myers", "FL")?.label).toBe("Fort Myers, FL");
    expect(lookupPlace("Mt Dora", "FL")?.label).toBe("Mount Dora, FL");
    expect(lookupPlace("Mt. Dora", "FL")?.label).toBe("Mount Dora, FL");
    expect(lookupPlace("Mount Dora", "FL")?.label).toBe("Mount Dora, FL");
  });

  it("still finds every place by its own name", () => {
    const places: Record<string, [string, number, number][]> = JSON.parse(
      readFileSync("src/lib/places/us-places.json", "utf8"),
    );
    const lost = Object.entries(places).flatMap(([state, list]) =>
      list
        .filter(([name]) => lookupPlace(name, state)?.label !== `${name}, ${state}`)
        .map(([name]) => `${name}, ${state}`),
    );
    expect(lost).toEqual([]);
  });

  it("answers null for what it cannot match", () => {
    expect(lookupPlace("Nowhereville", "FL")).toBeNull();
    expect(lookupPlace("Winter Haven", "")).toBeNull();
    expect(lookupPlace("", "FL")).toBeNull();
    expect(lookupPlace("Winter Haven", "constructor")).toBeNull();
  });

  it("has places for every state offered in the form", () => {
    const places = JSON.parse(readFileSync("src/lib/places/us-places.json", "utf8"));
    expect(US_STATES).toHaveLength(52);
    expect(Object.keys(places).sort()).toEqual(US_STATES.map((s) => s.code).sort());
  });
});

describe("buildPlaces", () => {
  const header = "USPS|NAME|LSAD|ALAND|INTPTLAT|INTPTLONG";
  const build = (...rows: string[]) => buildPlaces([header, ...rows].join("\n"));

  it("prefers an incorporated place to a CDP of the same name", () => {
    const places = build("FL|Springs CDP|57|900|1.0|-1.0", "FL|Springs city|25|100|2.0|-2.0");
    expect(places.FL).toEqual([["Springs", 2, -2]]);
  });

  it("moves a city whose Census point is far from it to downtown", () => {
    const places = build("CA|San Francisco city|25|900|37.7272|-123.0322");
    expect(places.CA).toEqual([["San Francisco", 37.7793, -122.4193]]);
  });

  it("then prefers the larger land area", () => {
    const places = build("FL|Springs town|43|100|1.0|-1.0", "FL|Springs city|25|900|2.123456|-2.5");
    expect(places.FL).toEqual([["Springs", 2.1235, -2.5]]);
  });
});
