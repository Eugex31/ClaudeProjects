/** When a Pi does things: the time zone it goes by, and how long "install now" holds. */

/** As long as a command waits to be collected. */
const INSTALL_NOW_MS = 15 * 60_000;

/** A Pi is online when it has reported this recently. */
export const ONLINE_WITHIN_MS = 3 * 60_000;

/** Zones that `Intl` still calls by a name a current Raspberry Pi OS no longer has. */
const RENAMED: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** `Intl` answers this for UTC under any of its names, or keeps one of these. */
const UTC = /^(Etc\/)?(UTC|UCT|GMT([+-]?0)?|Universal|Zulu|Greenwich)$/;

/**
 * The name of a location's time zone, as a Pi can look it up, or null when there
 * is no such zone or it is UTC, which is a zone that was never set. A location's
 * zone is free text, and a Pi would install releases by UTC in the evening.
 */
export function realTimeZone(zone: string | null | undefined): string | null {
  if (!zone) return null;
  let name: string;
  try {
    name = new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  // A bare offset is no zone a system can be set to.
  if (UTC.test(name) || /^[+-]/.test(name)) return null;
  return RENAMED[name] ?? name;
}

/**
 * Whether a release sent with "install now" is still to be installed at once. A
 * Pi that does not check in for longer waits for the night, so that one offline
 * for days does not restart in the middle of the day.
 */
export function installsNow(
  { installNow, releaseOrderedAt }: { installNow: boolean; releaseOrderedAt: Date | null },
  now: Date,
): boolean {
  if (!installNow || !releaseOrderedAt) return false;
  return now.getTime() - releaseOrderedAt.getTime() < INSTALL_NOW_MS;
}
