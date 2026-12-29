/**
 * The shapes of the weather card. Types only, and no imports: the Raspberry Pi
 * player page is built from this file too.
 */

export type WeatherIcon = "sun" | "moon" | "partly" | "cloud" | "rain" | "storm" | "snow" | "fog";

export type ForecastHour = {
  /** When the hour starts, with the location's offset. */
  at: string;
  /** The location's calendar date, `YYYY-MM-DD`. */
  date: string;
  label: string;
  temperature: number;
  condition: string;
  icon: WeatherIcon;
};

export type ForecastDay = {
  date: string;
  label: string;
  high: number | null;
  low: number | null;
  icon: WeatherIcon;
};

/** The forecast a screen is sent. */
export type WeatherCard = {
  place: string;
  unit: "F" | "C";
  fetchedAt: string;
  hours: ForecastHour[];
  days: ForecastDay[];
};

/** What the card shows at one moment. */
export type WeatherView = {
  place: string;
  unit: "F" | "C";
  now: { temperature: number; condition: string; icon: WeatherIcon };
  today: { high: number | null; low: number | null };
  hours: { label: string; temperature: number }[];
  days: { label: string; high: number | null; low: number | null; icon: WeatherIcon }[];
};
