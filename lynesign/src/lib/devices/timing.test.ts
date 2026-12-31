import { describe, it, expect } from "vitest";

import { realTimeZone } from "@/lib/devices/timing";

describe("realTimeZone", () => {
  it.each([
    ["America/Chicago", "America/Chicago"],
    ["america/new_york", "America/New_York"],
    ["US/Eastern", "America/New_York"],
    ["Europe/London", "Europe/London"],
  ])("reads %s as %s", (zone, name) => {
    expect(realTimeZone(zone)).toBe(name);
  });

  // Intl still answers with names that a current Raspberry Pi OS does not have.
  it.each([
    ["America/Indiana/Indianapolis", "America/Indiana/Indianapolis"],
    ["US/East-Indiana", "America/Indiana/Indianapolis"],
    ["America/Kentucky/Louisville", "America/Kentucky/Louisville"],
    ["America/Argentina/Buenos_Aires", "America/Argentina/Buenos_Aires"],
    ["Asia/Kolkata", "Asia/Kolkata"],
    ["asia/calcutta", "Asia/Kolkata"],
    ["Europe/Kyiv", "Europe/Kyiv"],
  ])("answers the current name for %s", (zone, name) => {
    expect(realTimeZone(zone)).toBe(name);
  });

  it.each([
    "UTC",
    "utc",
    "Etc/UTC",
    "etc/utc",
    "GMT",
    "Etc/GMT",
    "Etc/GMT+0",
    "Greenwich",
    "Zulu",
    "Eastern",
    "Not/AZone",
    "+00:00",
    "+05:00",
    "",
    null,
    undefined,
  ])("answers nothing for %s", (zone) => {
    expect(realTimeZone(zone)).toBeNull();
  });
});
