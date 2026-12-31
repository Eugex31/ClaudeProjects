// Builds src/lib/places/us-zips.json from the US Census ZCTA Gazetteer file
// (https://www2.census.gov/geo/docs/maps-data/data/gazetteer/).
//
//   node scripts/build-zips.mjs <path to 2025_Gaz_zcta_national.txt>
//
// The output is { zones: [name, ...], zips: { zip: [latitude, longitude, zone] } }.
// The time zone of each ZIP's centre is worked out here, once, with geo-tz, so
// that nothing is looked up for it at run time.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { find } from "geo-tz";

const degrees = (value) => Math.round(Number(value) * 10000) / 10000;

function main(input) {
  if (!input) throw new Error("Usage: node scripts/build-zips.mjs <ZCTA gazetteer file>");
  const [header, ...lines] = readFileSync(input, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const columns = header.split("|").map((column) => column.trim());
  const at = (name) => {
    const index = columns.indexOf(name);
    if (index === -1) throw new Error(`The ZIP file has no ${name} column.`);
    return index;
  };
  const [geoid, lat, lon] = ["GEOID", "INTPTLAT", "INTPTLONG"].map(at);

  const zones = [];
  const zips = [];
  for (const line of lines) {
    const fields = line.split("|").map((field) => field.trim());
    const latitude = degrees(fields[lat]);
    const longitude = degrees(fields[lon]);
    const [zone] = find(latitude, longitude);
    // Out at sea geo-tz answers a bare offset, which no system can be set to.
    if (!zone || zone.startsWith("Etc/")) {
      console.warn(`No time zone for ${fields[geoid]}, left out.`);
      continue;
    }
    if (!zones.includes(zone)) zones.push(zone);
    zips.push(`${JSON.stringify(fields[geoid])}:[${latitude},${longitude},${zones.indexOf(zone)}]`);
  }

  const output = fileURLToPath(new URL("../src/lib/places/us-zips.json", import.meta.url));
  writeFileSync(output, `{"zones":${JSON.stringify(zones)},"zips":{\n${zips.join(",\n")}\n}}\n`);
  console.log(`Wrote ${zips.length} ZIP codes in ${zones.length} time zones to ${output}`);
}

main(process.argv[2]);
