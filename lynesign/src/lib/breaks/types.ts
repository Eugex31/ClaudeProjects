/**
 * The shapes of a break as a screen is sent it. Types only: the Raspberry Pi
 * player page is built from this file too.
 */

import type { WeatherCard } from "../weather/types";

export type BreakSponsor = {
  id: string;
  name: string;
  /** Whether the banner is a video. */
  video: boolean;
  /** The banner's file. Named as it was when a sponsor had a logo, for the players that read it. */
  logo: { mediaId: string; url: string };
};

export type BreakPlan = {
  /** At least this long from one break to the next. */
  everySeconds: number;
  /** How long a break lasts. */
  seconds: number;
  card: WeatherCard;
  /** Who takes turns on the card. Empty means no sponsor line. */
  sponsors: BreakSponsor[];
};
