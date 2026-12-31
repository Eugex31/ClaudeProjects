"use client";

import * as React from "react";

import { zipTimeZone } from "@/app/(app)/locations/actions";
import type { LocationFormValues } from "@/components/app/location-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { realTimeZone } from "@/lib/devices/timing";
import { isUsState, OUTSIDE_US, US_STATES } from "@/lib/places/us-states";

const SELECT_CLASS =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** The five digits of a ZIP or ZIP+4, or null while it is neither. */
const digitsOf = (zip: string) => /^(\d{5})(-\d{4})?$/.exec(zip.trim())?.[1] ?? null;

/** What the state list starts on: nothing, unless the location already says. */
function startingState(location?: LocationFormValues): string {
  if (!location) return "";
  const { countryCode, region, timeZone } = location;
  const abroad = countryCode ? countryCode !== "US" : !isUsState(region) && timeZone !== "UTC";
  if (abroad) return OUTSIDE_US;
  return isUsState(region) ? region!.trim().toUpperCase() : "";
}

/** A list of real time zones, with no free text. */
function TimeZoneSelect({ current }: { current: string }) {
  const zones = Intl.supportedValuesOf("timeZone");
  const known = realTimeZone(current) !== null;
  return (
    <select
      id="location-timezone"
      name="timeZone"
      defaultValue={known ? current : ""}
      className={SELECT_CLASS}
    >
      <option value="" disabled>
        Choose a time zone
      </option>
      {known && !zones.includes(current) ? <option value={current}>{current}</option> : null}
      {zones.map((zone) => (
        <option key={zone} value={zone}>
          {zone}
        </option>
      ))}
    </select>
  );
}

/**
 * Street, ZIP code, city, state and time zone of the location form. In the US
 * the time zone comes from the ZIP code and is only shown. It is chosen from a
 * list outside the US, or for a ZIP code the built in list does not have.
 */
export function LocationAddressFields({ location }: { location?: LocationFormValues }) {
  const [state, setState] = React.useState(() => startingState(location));
  const [zip, setZip] = React.useState(location?.postalCode ?? "");
  const [found, setFound] = React.useState<{ digits: string; zone: string | null } | null>(null);
  const digits = digitsOf(zip);
  const abroad = state === OUTSIDE_US;

  React.useEffect(() => {
    if (!digits || abroad) return;
    let superseded = false;
    zipTimeZone(digits)
      .then((zone) => !superseded && setFound({ digits, zone }))
      // Saving works it out again, so a failure here costs only the preview.
      .catch(() => {});
    return () => {
      superseded = true;
    };
  }, [digits, abroad]);

  // What the list says about the ZIP code now in the box, if it has answered.
  const answer = found && found.digits === digits ? found : null;
  const choose = abroad || answer?.zone === null;

  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="location-street">Street address</Label>
        <Input id="location-street" name="addressLine1" defaultValue={location?.addressLine1 ?? ""} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="location-zip">{abroad ? "Postal code" : "ZIP code"}</Label>
        <Input
          id="location-zip"
          name="postalCode"
          value={zip}
          onChange={(event) => setZip(event.target.value)}
          autoComplete="postal-code"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="location-city">City</Label>
          <Input id="location-city" name="city" defaultValue={location?.city ?? ""} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="location-state">State</Label>
          <select
            id="location-state"
            name="region"
            value={state}
            onChange={(event) => setState(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="" disabled>
              Choose a state
            </option>
            {US_STATES.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
            <option value={OUTSIDE_US}>Outside the US</option>
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        {choose ? (
          <>
            <Label htmlFor="location-timezone">Time zone</Label>
            <TimeZoneSelect current={location?.timeZone ?? ""} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Time zone:{" "}
            {answer?.zone ? (
              <span className="text-foreground">{answer.zone} (set from the ZIP code)</span>
            ) : (
              "set from the ZIP code"
            )}
          </p>
        )}
      </div>
    </>
  );
}
