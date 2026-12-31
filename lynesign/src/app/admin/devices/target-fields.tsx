"use client";

import type { ScreenTarget, TargetCustomer } from "@/lib/devices/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Values that are no row's id. */
const NONE = "none";
const NEW = "new";

/** What has been chosen so far; `name` is that of a new screen. */
export type TargetChoice = { customer: string; location: string; screen: string; name: string };

export const NO_CHOICE: TargetChoice = { customer: NONE, location: "", screen: "", name: "" };

/** The screen chosen, null when no customer is, or what is still to be chosen. */
export function targetOf({
  customer,
  location,
  screen,
  name,
}: TargetChoice): { target: ScreenTarget | null } | { error: string } {
  if (customer === NONE) return { target: null };
  if (!location) return { error: "Choose a location." };
  if (!screen) return { error: "Choose a screen." };
  return {
    target: screen === NEW ? { locationId: location, name } : { screenId: screen },
  };
}

function Choice({
  id,
  label,
  value,
  placeholder,
  disabled,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  disabled?: boolean;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Customer, location and screen, the screen an existing one or a new one. With
 * `noneLabel`, choosing no customer is an answer of its own.
 */
export function TargetFields({
  customers,
  choice,
  noneLabel,
  onChange,
}: {
  customers: TargetCustomer[];
  choice: TargetChoice;
  noneLabel?: string;
  onChange: (choice: TargetChoice) => void;
}) {
  const locations = customers.find((c) => c.id === choice.customer)?.locations ?? [];
  const screens = locations.find((l) => l.id === choice.location)?.screens ?? [];

  return (
    <>
      <Choice
        id="target-customer"
        label="Customer"
        value={choice.customer === NONE && !noneLabel ? "" : choice.customer}
        placeholder="Choose a customer"
        options={[
          ...(noneLabel ? [{ value: NONE, label: noneLabel }] : []),
          ...customers.map((c) => ({ value: c.id, label: c.name })),
        ]}
        onChange={(customer) => onChange({ ...NO_CHOICE, customer })}
      />
      <Choice
        id="target-location"
        label="Location"
        value={choice.location}
        placeholder="Choose a location"
        disabled={locations.length === 0}
        options={locations.map((l) => ({ value: l.id, label: l.name }))}
        onChange={(location) => onChange({ ...choice, location, screen: "", name: "" })}
      />
      <Choice
        id="target-screen"
        label="Screen"
        value={choice.screen}
        placeholder="Choose a screen"
        disabled={!choice.location}
        options={[
          { value: NEW, label: "New screen" },
          ...screens.map((s) => ({
            value: s.id,
            label: s.heldBy ? `${s.name} (on ${s.heldBy})` : s.name,
          })),
        ]}
        onChange={(screen) => onChange({ ...choice, screen })}
      />
      {choice.screen === NEW ? (
        <div className="space-y-1.5">
          <Label htmlFor="target-name">Screen name</Label>
          <Input
            id="target-name"
            required
            value={choice.name}
            onChange={(event) => onChange({ ...choice, name: event.target.value })}
          />
        </div>
      ) : null}
    </>
  );
}
