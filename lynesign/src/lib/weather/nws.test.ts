import { afterEach, describe, it, expect, vi } from "vitest";
import { nwsForecast } from "@/lib/weather/nws";
import { ANSWERS, fakeService, period } from "@/lib/weather/fixtures";

const read = (fetchImpl: typeof fetch) => nwsForecast(28.02, -81.73, fetchImpl);

/** What the reader makes of one sky, by day or night. */
async function iconFor(shortForecast: string, isDaytime = true) {
  const { fetchImpl } = fakeService({
    ...ANSWERS,
    hourly: [period("2026-12-28T13:00:00-05:00", 57, shortForecast, isDaytime)],
  });
  return (await read(fetchImpl)).hours[0].icon;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("nwsForecast", () => {
  it("reads the hours, the days and the time zone", async () => {
    const { fetchImpl, calls } = fakeService();
    const forecast = await read(fetchImpl);

    expect(forecast.timeZone).toBe("America/New_York");
    expect(forecast.hours[0]).toEqual({
      at: "2026-12-28T13:00:00-05:00",
      date: "2026-12-28",
      label: "1 PM",
      temperature: 57,
      condition: "Mostly Cloudy",
      icon: "cloud",
    });
    expect(forecast.hours.map((h) => h.label)).toEqual(["1 PM", "2 PM", "3 PM"]);
    expect(forecast.days).toEqual([
      { date: "2026-12-28", label: "Mon", high: 62, low: 47, icon: "partly", condition: "Partly Sunny" },
      {
        date: "2026-12-29",
        label: "Tue",
        high: 60,
        low: 41,
        icon: "storm",
        condition: "Chance Showers And Thunderstorms",
      },
    ]);
    expect(calls[0].url).toBe("https://api.weather.gov/points/28.02,-81.73");
    expect(calls).toHaveLength(3);
  });

  it("asks with no more than 4 decimals", async () => {
    const { fetchImpl, calls } = fakeService();
    await nwsForecast(28.0222345, -81.7328567, fetchImpl);
    expect(calls[0].url).toBe("https://api.weather.gov/points/28.0222,-81.7329");
  });

  it("names itself, without anyone's email", async () => {
    const { fetchImpl, calls } = fakeService();
    await read(fetchImpl);
    for (const call of calls) {
      expect(new Headers(call.init?.headers).get("user-agent")).toBe("LyneSign-signage");
    }

    vi.stubEnv("WEATHER_USER_AGENT", "LyneSign-test");
    const second = fakeService();
    await read(second.fetchImpl);
    expect(new Headers(second.calls[0].init?.headers).get("user-agent")).toBe("LyneSign-test");
  });

  it("takes labels from the offset of each period, not the server's zone", async () => {
    const { fetchImpl } = fakeService({
      timeZone: "Pacific/Honolulu",
      hourly: [
        period("2026-12-29T00:00:00-10:00", 70, "Clear", false),
        period("2026-12-29T12:00:00-10:00", 80, "Sunny"),
      ],
      daily: [period("2026-12-29T18:00:00-10:00", 66, "Clear", false)],
    });
    const forecast = await read(fetchImpl);

    expect(forecast.hours.map((h) => h.label)).toEqual(["12 AM", "12 PM"]);
    expect(forecast.days).toEqual([
      { date: "2026-12-29", label: "Tue", high: null, low: 66, icon: "moon", condition: "Clear" },
    ]);
  });

  it("keeps a day of hours and no more", async () => {
    const hourly = Array.from({ length: 30 }, (_, i) =>
      period(new Date(Date.UTC(2026, 11, 28, i)).toISOString().replace(".000Z", "+00:00"), 50, "Sunny"),
    );
    const { fetchImpl } = fakeService({ ...ANSWERS, hourly });
    expect((await read(fetchImpl)).hours).toHaveLength(24);
  });

  it("picks an icon for the sky", async () => {
    expect(await iconFor("Mostly Cloudy")).toBe("cloud");
    expect(await iconFor("Partly Sunny")).toBe("partly");
    expect(await iconFor("Partly Cloudy", false)).toBe("partly");
    expect(await iconFor("Chance Showers And Thunderstorms")).toBe("storm");
    expect(await iconFor("Slight Chance T-storms")).toBe("storm");
    expect(await iconFor("Showers And T-storms Likely")).toBe("storm");
    expect(await iconFor("Slight Chance Rain Showers")).toBe("rain");
    expect(await iconFor("Chance Snow Showers")).toBe("snow");
    expect(await iconFor("Freezing Rain Likely")).toBe("snow");
    expect(await iconFor("Areas Of Freezing Fog")).toBe("fog");
    expect(await iconFor("Patchy Fog")).toBe("fog");
    expect(await iconFor("Clear", false)).toBe("moon");
    expect(await iconFor("Mostly Sunny")).toBe("sun");
  });

  it("throws on a 404", async () => {
    await expect(read(async () => new Response("{}", { status: 404 }))).rejects.toThrow(/404/);
  });

  it("throws on a body that is not JSON", async () => {
    await expect(read(async () => new Response("<html>busy</html>"))).rejects.toThrow();
  });

  it("throws on a period without a temperature", async () => {
    const bare = { ...ANSWERS.hourly[0], temperature: undefined };
    await expect(read(fakeService({ ...ANSWERS, hourly: [bare] }).fetchImpl)).rejects.toThrow();
    await expect(read(fakeService({ ...ANSWERS, daily: [bare] }).fetchImpl)).rejects.toThrow();
  });

  it("throws on half a forecast", async () => {
    await expect(read(fakeService({ ...ANSWERS, hourly: [] }).fetchImpl)).rejects.toThrow();
    await expect(read(fakeService({ ...ANSWERS, daily: [] }).fetchImpl)).rejects.toThrow();
    await expect(read(fakeService({ ...ANSWERS, timeZone: undefined }).fetchImpl)).rejects.toThrow();
  });

  it("throws on a temperature that is not in Fahrenheit", async () => {
    const celsius = { ...ANSWERS.hourly[0], temperatureUnit: "C" };
    await expect(read(fakeService({ ...ANSWERS, hourly: [celsius] }).fetchImpl)).rejects.toThrow();
  });

  it("gives up after 30 seconds, even on a fetch that ignores being aborted", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    let settled = false;
    const result = read((_url, init) => {
      signal = init?.signal;
      return new Promise<Response>(() => {});
    }).then(
      () => "answered",
      () => "gave up",
    );
    void result.then(() => (settled = true));

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe("gave up");
    expect(signal?.aborted).toBe(true);
  });
});
