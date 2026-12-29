/**
 * Made-up answers in the shape api.weather.gov gives, and a fetch that serves
 * them. For tests only: no test calls the real service.
 */

export type FakePeriod = {
  startTime: string;
  isDaytime: boolean;
  temperature?: number;
  temperatureUnit: string;
  shortForecast: string;
};

export function period(
  startTime: string,
  temperature: number,
  shortForecast: string,
  isDaytime = true,
): FakePeriod {
  return { startTime, isDaytime, temperature, temperatureUnit: "F", shortForecast };
}

const POINTS_PATH = /^\/points\/-?\d+(\.\d{1,4})?,-?\d+(\.\d{1,4})?$/;

export type FakeAnswers = { hourly: FakePeriod[]; daily: FakePeriod[]; timeZone?: string };

export const ANSWERS: FakeAnswers = {
  timeZone: "America/New_York",
  hourly: [
    period("2026-12-28T13:00:00-05:00", 57, "Mostly Cloudy"),
    period("2026-12-28T14:00:00-05:00", 58, "Mostly Cloudy"),
    period("2026-12-28T15:00:00-05:00", 32, "Sunny"),
  ],
  daily: [
    period("2026-12-28T13:00:00-05:00", 62, "Partly Sunny"),
    period("2026-12-28T18:00:00-05:00", 47, "Clear", false),
    period("2026-12-29T06:00:00-05:00", 60, "Chance Showers And Thunderstorms"),
    period("2026-12-29T18:00:00-05:00", 41, "Clear", false),
  ],
};

export function fakeService(answers: FakeAnswers = ANSWERS) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url: url.href, init });
    if (POINTS_PATH.test(url.pathname)) {
      return Response.json({
        properties: {
          timeZone: answers.timeZone,
          forecast: "https://api.weather.gov/gridpoints/TBW/1,2/forecast",
          forecastHourly: "https://api.weather.gov/gridpoints/TBW/1,2/forecast/hourly",
        },
      });
    }
    if (url.pathname.endsWith("/forecast/hourly")) {
      return Response.json({ properties: { periods: answers.hourly } });
    }
    if (url.pathname.endsWith("/forecast")) {
      return Response.json({ properties: { periods: answers.daily } });
    }
    return new Response("Not found", { status: 404 });
  };
  return { fetchImpl, calls };
}
