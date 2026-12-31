/** What the Devices and TVs pages accept. Safe to import in the browser. */

import { z } from "zod";

export const DEVICE_STATES = ["online", "offline", "retired"] as const;
export const DEVICE_STATE_LABELS = { online: "Online", offline: "Offline", retired: "Retired" };

export const DEVICE_COMMANDS = ["restart-player", "reboot"] as const;
export const COMMAND_LABELS = { "restart-player": "Restart player", reboot: "Restart Pi" };

const MAX_NAME = 64;
const MAX_NOTES = 2000;

/** Trimmed text, or null when nothing was typed. */
const optional = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((value) => value || null);

const required = (message: string, tooLong: string) =>
  z.string({ message }).trim().min(1, message).max(MAX_NAME, tooLong);

const notes = optional(MAX_NOTES, `Notes can be ${MAX_NOTES} characters at most.`);

export const deviceDetailsSchema = z.object({
  tag: optional(MAX_NAME, `A tag can be ${MAX_NAME} characters at most.`),
  notes,
});

const SIZE = "Enter the size in whole inches, 1 to 200.";

export const tvSchema = z.object({
  make: required("Enter the TV's make.", `A make can be ${MAX_NAME} characters at most.`),
  model: required("Enter the TV's model.", `A model can be ${MAX_NAME} characters at most.`),
  sizeInches: z
    .string()
    .trim()
    .regex(/^\d{0,3}$/, SIZE)
    .transform((value) => (value === "" ? null : Number(value)))
    .refine((size) => size === null || (size >= 1 && size <= 200), SIZE),
  serial: optional(MAX_NAME, `A serial number can be ${MAX_NAME} characters at most.`),
  notes,
  deviceId: optional(MAX_NAME, "Choose a Pi that is in service."),
});
