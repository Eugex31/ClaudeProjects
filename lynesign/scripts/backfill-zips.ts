/**
 * Sets the time zone and map position of locations saved before the ZIP code
 * did. Safe to run again.
 *
 *   npm run locations:from-zip
 */

import { backfillLocations } from "@/lib/places/backfill";

backfillLocations()
  .then(({ updated, left }) => {
    console.log(`Updated ${updated.length}: ${updated.join(", ")}`);
    if (left.length > 0) console.log(`Needs a state, ZIP code and city: ${left.join(", ")}`);
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
