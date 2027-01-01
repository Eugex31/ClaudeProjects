"use client";

import { US_STATES } from "@/lib/places/us-states";
import { Checkbox } from "@/components/ui/checkbox";

/** A tick box for each state. `chosen` holds their codes. */
export function StatesPicker({
  chosen,
  onChange,
}: {
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  return (
    <fieldset className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-input p-2">
      <legend className="sr-only">States</legend>
      {US_STATES.map((state) => (
        <label key={state.code} className="relative flex items-center gap-2">
          <Checkbox
            checked={chosen.includes(state.code)}
            onCheckedChange={(checked) =>
              onChange(
                checked === true
                  ? [...chosen, state.code]
                  : chosen.filter((code) => code !== state.code),
              )
            }
          />
          {state.name}
        </label>
      ))}
    </fieldset>
  );
}
