// Builds src/lib/places/us-places.json from the US Census Gazetteer place file
// (https://www2.census.gov/geo/docs/maps-data/data/gazetteer/).
//
//   node scripts/build-places.mjs <path to 2025_Gaz_place_national.txt>
//
// The output is { state: [[name, latitude, longitude], ...] }, each state's list
// in order of preference: when two names match, the lookup takes the first.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

// The legal kind of place the Census writes after each name. Case matters:
// "Carson City" keeps its "City".
const SUFFIX = / (city and borough|city|town|village|borough|CDP|municipality|comunidad|zona urbana)$/;

// Census designated places and their Puerto Rico forms are not incorporated.
const UNINCORPORATED = new Set(["55", "57", "62"]);

// Well known cities the Census only lists under another name.
const ALIASES = {
  "CA|El Paso de Robles (Paso Robles)": "Paso Robles",
  "CA|San Buenaventura (Ventura)": "Ventura",
  "GA|Athens-Clarke County unified government": "Athens",
  "GA|Augusta-Richmond County consolidated government": "Augusta",
  "GA|Macon-Bibb County": "Macon",
  "HI|Urban Honolulu": "Honolulu",
  "ID|Boise City": "Boise",
  "KY|Lexington-Fayette urban county": "Lexington",
  "MT|Butte-Silver Bow": "Butte",
  "TN|Nashville-Davidson metropolitan government": "Nashville",
};

// The Census point is inside the city's legal boundary, which can take in sea,
// islands or empty land far from where people live: San Francisco's is offshore.
// These are downtown (city hall) instead, for well known places among the large
// or watery ones whose point is more than about 10 km off.
const CENTRES = {
  "AK|Anchorage": [61.2176, -149.8997],
  "AK|Juneau": [58.3019, -134.4197],
  "AK|Manokotak": [58.9814, -159.0583],
  "AK|Sitka": [57.0531, -135.33],
  "AK|Wrangell": [56.4708, -132.3767],
  "AZ|Goodyear": [33.4353, -112.3576],
  "AZ|Mesa": [33.4152, -111.8315],
  "AZ|Peoria": [33.5806, -112.2374],
  "AZ|Phoenix": [33.4484, -112.074],
  "AZ|Scottsdale": [33.4942, -111.9261],
  "AZ|Yuma": [32.6927, -114.6277],
  "CA|California City": [35.1258, -117.9859],
  "CA|Los Angeles": [34.0537, -118.2427],
  "CA|San Diego": [32.7174, -117.1628],
  "CA|San Francisco": [37.7793, -122.4193],
  "GA|Augusta-Richmond County consolidated government": [33.4735, -81.9748],
  "GA|Columbus": [32.461, -84.9877],
  "GA|Savannah": [32.0809, -81.0912],
  "LA|New Orleans": [29.9537, -90.0777],
  "MT|Anaconda-Deer Lodge County": [46.1285, -112.9423],
  "MT|Butte-Silver Bow": [46.0038, -112.5348],
  "NV|Boulder City": [35.9786, -114.8325],
  "NV|Las Vegas": [36.1699, -115.1398],
  "NV|North Las Vegas": [36.1955, -115.1185],
  "SC|Columbia": [34.0007, -81.0348],
  "TX|Corpus Christi": [27.8006, -97.3964],
  "TX|El Paso": [31.7587, -106.4869],
  "TX|Galveston": [29.3013, -94.7977],
  "TX|Port Isabel": [26.0734, -97.2086],
};

const degrees = (value) => Math.round(Number(value) * 10000) / 10000;

/**
 * Turns the text of the Gazetteer place file into the lookup's data.
 * @param {string} text
 * @returns {Record<string, [string, number, number][]>}
 */
export function buildPlaces(text) {
  const [header, ...lines] = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  const columns = header.split("|").map((column) => column.trim());
  const at = (name) => {
    const index = columns.indexOf(name);
    if (index === -1) throw new Error(`The place file has no ${name} column.`);
    return index;
  };
  const [usps, fullName, lsad, aland, lat, lon] = [
    "USPS", "NAME", "LSAD", "ALAND", "INTPTLAT", "INTPTLONG",
  ].map(at);

  const places = lines.map((line) => {
    const fields = line.split("|").map((field) => field.trim());
    return {
      state: fields[usps],
      name: fields[fullName].replace(/ \(balance\)$/, "").replace(SUFFIX, ""),
      incorporated: !UNINCORPORATED.has(fields[lsad]),
      area: Number(fields[aland]),
      latitude: degrees(fields[lat]),
      longitude: degrees(fields[lon]),
    };
  });
  for (const place of places) {
    const centre = CENTRES[`${place.state}|${place.name}`];
    if (centre) [place.latitude, place.longitude] = centre;
  }
  places.sort((a, b) => b.incorporated - a.incorporated || b.area - a.area);
  // Last, so that a place really called by the alias wins.
  const aliases = places.flatMap((place) => {
    const alias = ALIASES[`${place.state}|${place.name}`];
    return alias ? [{ ...place, name: alias }] : [];
  });

  const states = {};
  const seen = new Set();
  for (const { state, name, latitude, longitude } of [...places, ...aliases]) {
    if (seen.has(`${state}|${name}`)) continue;
    seen.add(`${state}|${name}`);
    (states[state] ??= []).push([name, latitude, longitude]);
  }
  return states;
}

function main(input) {
  if (!input) throw new Error("Usage: node scripts/build-places.mjs <gazetteer place file>");
  const states = buildPlaces(readFileSync(input, "utf8"));
  // One line per state keeps the file small and a later rebuild readable.
  const lines = Object.keys(states)
    .sort()
    .map((state) => `${JSON.stringify(state)}:${JSON.stringify(states[state])}`);
  const output = fileURLToPath(new URL("../src/lib/places/us-places.json", import.meta.url));
  writeFileSync(output, `{\n${lines.join(",\n")}\n}\n`);
  const count = Object.values(states).reduce((sum, list) => sum + list.length, 0);
  console.log(`Wrote ${count} places in ${lines.length} states to ${output}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]);
}
