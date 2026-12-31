/**
 * What the working hours field of a form means for the database column.
 */

import { Prisma } from "@prisma/client";

import { parseWeek, type Week } from "./week";

export const BAD_HOURS = "Check the working hours.";
/** Without a time zone a player is sent no hours and stays on. */
export const NO_CLOCK =
  "Give the location a ZIP code or time zone first, so that the hours can be followed.";

/**
 * A week as JSON sets it, and an empty field removes it. Null for anything else.
 */
export function hoursColumn(field: unknown): Week | typeof Prisma.DbNull | null {
  if (field === "") return Prisma.DbNull;
  if (typeof field !== "string") return null;
  try {
    return parseWeek(JSON.parse(field));
  } catch {
    return null;
  }
}
