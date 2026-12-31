/**
 * Where a US street address is, from the Census geocoder, which is free and
 * needs no key. It only improves on the centre of the ZIP area, so every kind of
 * failure answers null and nothing is thrown.
 */

const ENDPOINT = "https://geocoding.geo.census.gov/geocoder/locations/address";
const TIMEOUT_MS = 5_000;

export async function geocodeStreet(
  address: { street: string; city: string; state: string; zip: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ latitude: number; longitude: number } | null> {
  const query = new URLSearchParams({
    ...address,
    benchmark: "Public_AR_Current",
    format: "json",
  });
  try {
    const response = await fetchImpl(`${ENDPOINT}?${query}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      result?: { addressMatches?: Array<{ coordinates?: { x?: unknown; y?: unknown } }> };
    };
    const { x, y } = body.result?.addressMatches?.[0]?.coordinates ?? {};
    return typeof x === "number" && typeof y === "number" ? { latitude: y, longitude: x } : null;
  } catch {
    return null;
  }
}
