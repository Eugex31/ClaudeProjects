import { describe, expect, it, vi } from "vitest";

import { geocodeStreet } from "./census-geocoder";

const address = { street: "5716 Fondren Rd", city: "Houston", state: "TX", zip: "77036" };

const answering = (body: unknown, ok = true) =>
  vi.fn().mockResolvedValue({ ok, json: async () => body }) as unknown as typeof fetch;

const found = { result: { addressMatches: [{ coordinates: { x: -95.5204563, y: 29.7185861 } }] } };

describe("geocodeStreet", () => {
  it("asks the Census for the address and reads where it is", async () => {
    const fetchImpl = answering(found);

    expect(await geocodeStreet(address, fetchImpl)).toEqual({
      latitude: 29.7185861,
      longitude: -95.5204563,
    });

    const url = new URL(vi.mocked(fetchImpl).mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe(
      "https://geocoding.geo.census.gov/geocoder/locations/address",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ...address,
      benchmark: "Public_AR_Current",
      format: "json",
    });
  });

  it.each([
    ["no match", answering({ result: { addressMatches: [] } })],
    ["a refusal", answering(found, false)],
    ["a strange answer", answering({ nothing: true })],
    ["coordinates that are not numbers", answering({ result: { addressMatches: [{ coordinates: { x: "a" } }] } })],
    ["no network", vi.fn().mockRejectedValue(new Error("offline")) as unknown as typeof fetch],
  ])("answers null on %s", async (_name, fetchImpl) => {
    expect(await geocodeStreet(address, fetchImpl)).toBeNull();
  });
});
