import { describe, it, expect } from "vitest";

import { addressOf, takeTry, tooManyTries } from "@/lib/rate-limit";

const MINUTE = 60_000;
const at = (minutes: number) => 1_800_000_000_000 + minutes * MINUTE;

/** How many tries `address` still gets at `when`. */
function left(address: string, when: number): number {
  let tries = 0;
  while (takeTry("signIn", address, when)) tries += 1;
  return tries;
}

describe("addressOf", () => {
  it("is the address the proxy added last, whatever was claimed before it", () => {
    expect(addressOf(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe(
      "203.0.113.9",
    );
  });

  it("is null without one", () => {
    expect(addressOf(new Headers())).toBeNull();
    expect(addressOf(new Headers({ "x-forwarded-for": " " }))).toBeNull();
  });
});

describe("takeTry", () => {
  it("gives an address ten tries at signing in, and another address its own", () => {
    expect(left("198.51.100.1", at(0))).toBe(10);
    expect(takeTry("signIn", "198.51.100.1", at(1))).toBeNull();
    expect(takeTry("signIn", "198.51.100.2", at(1))).not.toBeNull();
    expect(takeTry("pair", "198.51.100.1", at(1))).not.toBeNull();
  });

  it("gives them back as they grow old", () => {
    expect(left("198.51.100.3", at(0))).toBe(10);
    expect(takeTry("signIn", "198.51.100.3", at(14))).toBeNull();
    expect(left("198.51.100.3", at(15))).toBe(10);
  });

  it("does not count a try given back", () => {
    for (let i = 0; i < 25; i += 1) takeTry("signIn", "198.51.100.4", at(0))!.giveBack();
    expect(left("198.51.100.4", at(0))).toBe(10);
  });

  it("does not count a refused try against later ones", () => {
    left("198.51.100.5", at(0));
    for (let i = 0; i < 50; i += 1) takeTry("signIn", "198.51.100.5", at(10));
    expect(left("198.51.100.5", at(15))).toBe(10);
  });

  it.each(["127.0.0.1", "::1", "::ffff:127.0.0.1", null])(
    "never refuses this computer itself: %s",
    (address) => {
      for (let i = 0; i < 100; i += 1) expect(takeTry("signIn", address, at(0))).not.toBeNull();
    },
  );

  it("says how long to wait", () => {
    expect(tooManyTries("signIn")).toBe("Too many tries. Wait 15 minutes and try again.");
    expect(tooManyTries("signUp")).toBe("Too many tries. Wait 60 minutes and try again.");
  });
});
