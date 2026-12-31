"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ALL_DAY, type Week } from "@/lib/hours/week";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SELECT_CLASS =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Narrow enough for two to fit a dialog. */
const TIME_CLASS = "w-auto min-w-26 flex-1 px-1.5 text-sm";

type Mode = "none" | "all" | "set";
type Row = { closed: boolean; open: string; close: string };

const toTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const toMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Weekdays from 9 to 5, where new hours start. */
const starting = (day: number): Row => ({
  closed: day === 0 || day === 6,
  open: "09:00",
  close: "17:00",
});

function rowsOf(week: Week): Row[] {
  return week.map((day, index) =>
    day
      ? { closed: false, open: toTime(day[0]), close: toTime(day[1]) }
      : { ...starting(index), closed: true },
  );
}

const isAllDay = (week: Week) => week.every((day) => day?.[0] === 0 && day[1] === 0);

/**
 * The working hours of a location, or of one screen, as a form field. Submits a
 * week as JSON under `name`, or an empty value: no hours for a location, those of
 * its location for a screen.
 */
export function HoursFields({
  name,
  defaultValue,
  ofScreen = false,
}: {
  name: string;
  defaultValue: Week | null;
  ofScreen?: boolean;
}) {
  const [mode, setMode] = React.useState<Mode>(() =>
    defaultValue === null ? "none" : ofScreen && isAllDay(defaultValue) ? "all" : "set",
  );
  const [rows, setRows] = React.useState<Row[]>(() =>
    mode === "set" ? rowsOf(defaultValue!) : DAYS.map((_, day) => starting(day)),
  );
  const id = React.useId();

  const change = (day: number, part: Partial<Row>) =>
    setRows((all) => all.map((row, index) => (index === day ? { ...row, ...part } : row)));

  const week: Week = rows.map((row) =>
    row.closed ? null : [toMinute(row.open), toMinute(row.close)],
  );
  const value = mode === "none" ? "" : JSON.stringify(mode === "all" ? ALL_DAY : week);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Working hours</Label>
      <select
        id={id}
        value={mode}
        onChange={(event) => setMode(event.target.value as Mode)}
        className={SELECT_CLASS}
      >
        <option value="none">{ofScreen ? "Same as its location" : "Open all day, every day"}</option>
        {ofScreen ? <option value="all">All day</option> : null}
        <option value="set">{ofScreen ? "Its own hours" : "Set hours for each day"}</option>
      </select>
      <input type="hidden" name={name} value={value} />

      {mode === "set" ? (
        <>
          {DAYS.map((day, index) => {
            const row = rows[index]!;
            // Wraps on a phone, where the two times do not fit beside the day.
            return (
              <div key={day} className="flex min-h-8 flex-wrap items-center gap-1.5 text-sm">
                <span className="w-8 shrink-0">{day.slice(0, 3)}</span>
                <label className="flex shrink-0 items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label={`${day} closed`}
                    checked={row.closed}
                    onChange={(event) => change(index, { closed: event.target.checked })}
                  />
                  Closed
                </label>
                {row.closed ? null : (
                  <>
                    <Input
                      type="time"
                      className={TIME_CLASS}
                      aria-label={`${day} opens`}
                      value={row.open}
                      onChange={(event) => change(index, { open: event.target.value })}
                      required
                    />
                    <Input
                      type="time"
                      className={TIME_CLASS}
                      aria-label={`${day} closes`}
                      value={row.close}
                      onChange={(event) => change(index, { close: event.target.value })}
                      required
                    />
                  </>
                )}
              </div>
            );
          })}
          <p className="text-xs text-body">
            Outside these hours the screen and its TV sleep. A closing time earlier than the
            opening one is on the next day.
          </p>
        </>
      ) : null}
    </div>
  );
}
