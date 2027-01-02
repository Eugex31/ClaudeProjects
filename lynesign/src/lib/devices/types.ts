/**
 * What LyneSign and its Raspberry Pis say to each other, and what the admin area
 * asks for. Types only, so that the player can import them.
 */

import type { Week } from "@/lib/hours/week";
import type { DEVICE_COMMANDS, DEVICE_STATES } from "@/lib/validation/devices";

/** Online means the Pi checked in within the last 3 minutes. */
export type DeviceState = (typeof DEVICE_STATES)[number];

export type DeviceCommand = (typeof DEVICE_COMMANDS)[number];

/** A Pi in the team's list. A field with nothing to say is null. */
export type DeviceRow = {
  id: string;
  serial: string;
  tag: string | null;
  organizationId: string | null;
  customer: string | null;
  location: string | null;
  screen: string | null;
  playerVersion: string | null;
  memoryBytes: number | null;
  lastSeenAt: Date | null;
  state: DeviceState;
  /** Online, and its screen says it sleeps. */
  asleep: boolean;
};

export type DeviceDetail = {
  id: string;
  serial: string;
  tag: string | null;
  notes: string | null;
  state: DeviceState;
  /** Online, and its screen says it sleeps. */
  asleep: boolean;
  lastSeenAt: Date | null;
  enrolledAt: Date;
  retiredAt: Date | null;
  report: DeviceReport | null;
  screen: {
    id: string;
    name: string;
    location: string;
    customer: string;
    hours: Week | null;
  } | null;
  /** A release sent to the Pi that it has yet to install. */
  pendingRelease: string | null;
  /** It waits because the screen's location has no real time zone to install it by. */
  needsTimeZone: boolean;
  /** The Pi rolled back the release it was last sent. */
  updateFailed: boolean;
  /** The TV as entered in the inventory. */
  tv: { make: string; model: string; sizeInches: number | null; serial: string | null } | null;
  /** Newest first. `version` is that of a release sent. */
  history: {
    id: string;
    at: Date;
    action: string;
    by: string;
    command: DeviceCommand | null;
    version: string | null;
  }[];
};

/** A license code that is neither used nor cancelled. The names are null with no screen. */
export type LicenseCodeRow = {
  id: string;
  /** Its last four characters. */
  hint: string;
  createdAt: Date;
  customer: string | null;
  location: string | null;
  screen: string | null;
};

/** A customer and where in it a Pi can be put. */
export type TargetCustomer = {
  id: string;
  name: string;
  locations: {
    id: string;
    name: string;
    /** `heldBy` is the tag or serial of the Pi that has the screen. */
    screens: { id: string; name: string; heldBy: string | null }[];
  }[];
};

/** The screen a Pi is to play: an existing one, or a new one at a location. */
export type ScreenTarget = { screenId: string } | { locationId: string; name: string };

export type EnrolInput = {
  code: string;
  serial: string;
  /** The token of the screen the Pi is paired with, if it is paired with one. */
  screenToken: string | null;
};

export type EnrolReply = { deviceKey: string };

/** What a Pi says about itself at each check-in. A field it cannot read is null. */
export type DeviceReport = {
  serial: string;
  model: string;
  osVersion: string;
  playerVersion: string;
  uptimeSeconds: number;
  temperatureC: number | null;
  /** The bit mask of `vcgencmd get_throttled`. */
  throttled: number | null;
  freeBytes: number | null;
  /** The RAM the system sees. A Pi on an older release does not say. */
  memoryBytes?: number | null;
  network: { type: "ethernet" | "wifi" | "none"; ip: string | null };
  /** What the TV on the HDMI port says about itself. */
  tv: { make: string; model: string; width: number; height: number } | null;
  /** The screen the Pi holds a token for. */
  screenId: string | null;
  /** A release that was rolled back. */
  failedVersion: string | null;
};

export type CheckInReply = {
  ok: true;
  screen:
    | { kind: "keep" }
    | { kind: "none" }
    | { kind: "use"; screenId: string; deviceToken: string; pollIntervalSeconds: number };
  /** The time zone of the screen's location, when it has a screen and one is set. */
  timeZone: string | null;
  command: "restart-player" | "reboot" | null;
  release: { id: string; version: string; url: string } | null;
};
