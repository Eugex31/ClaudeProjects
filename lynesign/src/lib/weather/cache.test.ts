import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import type { Location } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { logger } from "@/lib/logging";
import { weatherFor } from "@/lib/weather/cache";
import { ANSWERS, fakeService } from "@/lib/weather/fixtures";

const START = new Date("2026-12-28T13:00:00-05:00");
const after = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

const down = () => Promise.reject(new TypeError("fetch failed"));

/** A service that answers only once it is let go. */
function held(answer: typeof fetch) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const fetchImpl = vi.fn<typeof fetch>(async (...args) => {
    await gate;
    return answer(...args);
  });
  return { fetchImpl, release };
}

/** Waits for a refresh that no caller is waiting on to be saved. */
function saved(at: Date) {
  return vi.waitFor(async () => {
    const row = await prisma.weatherForecast.findFirst();
    expect(row?.fetchedAt?.toISOString()).toBe(at.toISOString());
  });
}

/** Waits for a refresh that no caller is waiting on to fail. */
function failures() {
  const warned = vi.spyOn(logger, "warn").mockImplementation(() => {});
  return () => vi.waitFor(() => expect(warned).toHaveBeenCalled());
}

/** Lets a call get as far as it can without the service or a timer. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

let orgId: string;

/** A location already matched to Winter Haven, unless told otherwise. */
// The hours are left out: a row read as null cannot be written back as it is.
function location(over: Omit<Partial<Location>, "hours"> = {}): Promise<Location> {
  return prisma.location.create({
    data: {
      organizationId: orgId,
      name: "Front desk",
      city: "Winter Haven",
      region: "FL",
      countryCode: "US",
      latitude: 28.0222,
      longitude: -81.7329,
      matchedPlace: "Winter Haven, FL",
      ...over,
    },
  });
}

const unmatched = { latitude: null, longitude: null, matchedPlace: null };

beforeEach(async () => {
  await prisma.weatherForecast.deleteMany();
  const org = await prisma.organization.create({
    data: { name: "weather-test", slug: `weather-${Date.now()}-${Math.random()}` },
  });
  orgId = org.id;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await prisma.location.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.deleteMany({ where: { id: orgId } });
  await prisma.weatherForecast.deleteMany();
});

describe("weatherFor", () => {
  it("builds the card for the location", async () => {
    const { fetchImpl } = fakeService();
    const result = await weatherFor(await location(), START, { fetch: fetchImpl });

    expect(result!.timeZone).toBe("America/New_York");
    expect(result!.card).toMatchObject({
      place: "Winter Haven",
      unit: "F",
      fetchedAt: START.toISOString(),
    });
    expect(result!.card.hours.map((h) => h.temperature)).toEqual([57, 58, 32]);
    expect(result!.card.days[0]).toMatchObject({ label: "Mon", high: 62, low: 47 });
  });

  it("does not fetch again within 30 minutes, and does after", async () => {
    const service = fakeService();
    const here = await location();
    await weatherFor(here, START, { fetch: service.fetchImpl });

    const second = await weatherFor(here, after(29), { fetch: service.fetchImpl });
    expect(second!.card.fetchedAt).toBe(START.toISOString());
    expect(service.calls).toHaveLength(3);

    const third = await weatherFor(here, after(30), { fetch: service.fetchImpl });
    expect(third!.card.fetchedAt).toBe(START.toISOString());

    await saved(after(30));
    const fourth = await weatherFor(here, after(31), { fetch: service.fetchImpl });
    expect(fourth!.card.fetchedAt).toBe(after(30).toISOString());
    expect(service.calls).toHaveLength(6);
  });

  it("returns the old card when the service fails, until it is 3 hours old", async () => {
    const here = await location();
    await weatherFor(here, START, { fetch: fakeService().fetchImpl });

    const failed = failures();
    const old = await weatherFor(here, after(60), { fetch: down });
    expect(old!.card.fetchedAt).toBe(START.toISOString());
    await failed();
    expect(await weatherFor(here, after(181), { fetch: down })).toBeNull();
  });

  it("returns null when the first fetch fails, and waits 5 minutes to retry", async () => {
    const here = await location();
    const failing = vi.fn(down);
    expect(await weatherFor(here, START, { fetch: failing })).toBeNull();
    expect(await weatherFor(here, after(4), { fetch: failing })).toBeNull();
    expect(failing).toHaveBeenCalledTimes(1);

    const service = fakeService();
    expect(await weatherFor(here, after(5), { fetch: service.fetchImpl })).not.toBeNull();
    expect(service.calls).toHaveLength(3);
  });

  it("does not retry for 5 minutes after failing over an old card", async () => {
    const here = await location();
    await weatherFor(here, START, { fetch: fakeService().fetchImpl });
    const failing = vi.fn(down);

    const failed = failures();
    await weatherFor(here, after(31), { fetch: failing });
    // Ended, so that only the retry rule is left to stop a second try.
    await failed();
    const waiting = await weatherFor(here, after(35), { fetch: failing });

    expect(waiting!.card.fetchedAt).toBe(START.toISOString());
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("returns a card over 30 minutes old at once and refreshes it behind", async () => {
    const here = await location();
    await weatherFor(here, START, { fetch: fakeService().fetchImpl });
    const { fetchImpl, release } = held(fakeService().fetchImpl);

    // No timer is moved on, so this cannot have waited for one.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = await weatherFor(here, after(31), { fetch: fetchImpl });
    const again = await weatherFor(here, after(37), { fetch: fetchImpl });
    expect(first!.card.fetchedAt).toBe(START.toISOString());
    expect(again!.card.fetchedAt).toBe(START.toISOString());
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
    release();
    await saved(after(31));
    const next = await weatherFor(here, after(38), { fetch: fetchImpl });
    expect(next!.card.fetchedAt).toBe(after(31).toISOString());
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("with nothing saved, waits 5 seconds and keeps what comes later", async () => {
    const here = await location();
    const { fetchImpl, release } = held(fakeService().fetchImpl);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    let answer: unknown = "waiting";
    const first = weatherFor(here, START, { fetch: fetchImpl }).then((r) => (answer = r));
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    await settle();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(answer).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await first).toBeNull();

    // Past the retry wait by the clock given, but the first fetch is still going.
    const second = weatherFor(here, after(6), { fetch: fetchImpl });
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await second).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
    release();
    await saved(START);
    const third = await weatherFor(here, after(7), { fetch: fetchImpl });
    expect(third!.card.fetchedAt).toBe(START.toISOString());
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives a caller that waits the answer that arrives in time", async () => {
    const here = await location();
    const { fetchImpl, release } = held(fakeService().fetchImpl);
    const result = weatherFor(here, START, { fetch: fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    release();
    expect((await result)!.card.fetchedAt).toBe(START.toISOString());
  });

  it("does not return a card over 3 hours old while its refresh is still going", async () => {
    const here = await location();
    await weatherFor(here, START, { fetch: fakeService().fetchImpl });
    const { fetchImpl, release } = held(fakeService().fetchImpl);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    expect(await weatherFor(here, after(180), { fetch: fetchImpl })).not.toBeNull();
    const late = weatherFor(here, after(181), { fetch: fetchImpl });
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await late).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
    release();
    await saved(after(180));
  });

  it("only logs a fetch that fails after its caller has gone, then retries", async () => {
    const here = await location();
    const failed = failures();
    const { fetchImpl, release } = held(down);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const first = weatherFor(here, START, { fetch: fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await first).toBeNull();

    // An unhandled rejection from here on would fail the run.
    vi.useRealTimers();
    release();
    await failed();
    expect(await weatherFor(here, after(5), { fetch: fakeService().fetchImpl })).not.toBeNull();
  });

  it("fetches once for twenty calls at once", async () => {
    const service = fakeService();
    const here = await location();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => weatherFor(here, START, { fetch: service.fetchImpl })),
    );

    expect(service.calls).toHaveLength(3);
    expect(results.every((r) => r!.card.hours.length === 3)).toBe(true);
  });

  it("shares one forecast between two locations at a place, each in its own unit", async () => {
    const service = fakeService();
    const fahrenheit = await location();
    const celsius = await location({ temperatureUnit: "C" });
    const [f, c] = await Promise.all([
      weatherFor(fahrenheit, START, { fetch: service.fetchImpl }),
      weatherFor(celsius, START, { fetch: service.fetchImpl }),
    ]);

    expect(service.calls).toHaveLength(3);
    expect(f!.card.unit).toBe("F");
    expect(c!.card.unit).toBe("C");
    expect(f!.card.hours[2].temperature).toBe(32);
    expect(c!.card.hours[2].temperature).toBe(0);
    expect(c!.card.days[0]).toMatchObject({ high: 17, low: 8 });
  });

  it("converts to Celsius and keeps a missing high missing", async () => {
    const { fetchImpl } = fakeService({ ...ANSWERS, daily: [ANSWERS.daily[1]] });
    const result = await weatherFor(await location({ temperatureUnit: "C" }), START, {
      fetch: fetchImpl,
    });
    expect(result!.card.days[0]).toMatchObject({ high: null, low: 8 });
  });

  it("matches a location that has a city and state but no coordinates, and saves it", async () => {
    const here = await location({ ...unmatched, city: " winter haven ", region: "fl", countryCode: null });
    const result = await weatherFor(here, START, { fetch: fakeService().fetchImpl });

    expect(result!.card.place).toBe("Winter Haven");
    const saved = await prisma.location.findUniqueOrThrow({ where: { id: here.id } });
    expect(saved.matchedPlace).toBe("Winter Haven, FL");
    expect(saved.countryCode).toBe("US");
    expect(saved.latitude).toBeCloseTo(28.0, 0);
    expect(saved.longitude).toBeCloseTo(-81.7, 0);
  });

  it("does not use coordinates that have no matched place", async () => {
    const service = fakeService();
    const imported = await location({ matchedPlace: null, latitude: 47.6, longitude: -122.3 });
    await weatherFor(imported, START, { fetch: service.fetchImpl });

    expect(service.calls[0].url).not.toContain("47.6");
    const saved = await prisma.location.findUniqueOrThrow({ where: { id: imported.id } });
    expect(saved.matchedPlace).toBe("Winter Haven, FL");
    expect(saved.latitude).toBeCloseTo(28.0, 0);
  });

  it("returns null for a city that cannot be matched, without fetching", async () => {
    const fetching = vi.fn(down);
    const nowhere = await location({ ...unmatched, city: "Nowhereville" });
    const noCity = await location({ ...unmatched, city: null });

    expect(await weatherFor(nowhere, START, { fetch: fetching })).toBeNull();
    expect(await weatherFor(noCity, START, { fetch: fetching })).toBeNull();
    expect(fetching).not.toHaveBeenCalled();
  });

  it("returns null outside the US without fetching or looking up", async () => {
    const fetching = vi.fn(down);
    const abroad = await location({ ...unmatched, countryCode: "CA" });
    const noCountry = await location({ ...unmatched, countryCode: null, region: "Ontario" });
    const matchedAbroad = await location({ countryCode: "GB" });

    for (const here of [abroad, noCountry, matchedAbroad]) {
      expect(await weatherFor(here, START, { fetch: fetching })).toBeNull();
    }
    expect(fetching).not.toHaveBeenCalled();
    const saved = await prisma.location.findUniqueOrThrow({ where: { id: abroad.id } });
    expect(saved.matchedPlace).toBeNull();
  });

  it("never throws", async () => {
    const here = await location();
    const spy = vi.spyOn(prisma.weatherForecast, "findUnique").mockRejectedValue(new Error("database gone"));
    try {
      // The service would answer, so only the database can be why there is no card.
      expect(await weatherFor(here, START, { fetch: fakeService().fetchImpl })).toBeNull();
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
