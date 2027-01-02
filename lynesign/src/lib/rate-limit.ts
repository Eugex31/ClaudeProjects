/**
 * How often one address may try the things that can be guessed or abused without
 * signing in. Counted in memory, so a restart forgets it, which is enough for the
 * one web server LyneSign runs.
 */

import { headers } from "next/headers";

const LIMITS = {
  signIn: { tries: 10, minutes: 15 },
  signUp: { tries: 10, minutes: 60 },
  passwordReset: { tries: 5, minutes: 60 },
  pair: { tries: 10, minutes: 15 },
  enrol: { tries: 10, minutes: 15 },
} as const;

export type Limited = keyof typeof LIMITS;

const MINUTE = 60_000;
const LONGEST = Math.max(...Object.values(LIMITS).map(({ minutes }) => minutes)) * MINUTE;
/** Past this many addresses, those with nothing recent are forgotten. */
const SWEEP_ABOVE = 10_000;

/** On globalThis: Next builds pages and routes apart, and they share the count. */
const g = globalThis as unknown as { tries?: Map<string, number[]> };
const tries = (g.tries ??= new Map<string, number[]>());

/**
 * The address a request came from: the last of `x-forwarded-for`, which is the
 * one the proxy in front wrote. Whatever a caller claims comes before it.
 */
export function addressOf(from: { get(name: string): string | null }): string | null {
  return from.get("x-forwarded-for")?.split(",").pop()?.trim() || null;
}

/** This computer: development and the browser tests, never a visitor. */
const local = (address: string) =>
  address === "::1" || address.startsWith("127.") || address.startsWith("::ffff:127.");

/**
 * Counts a try, or returns null when `address` has had its share. `giveBack`
 * uncounts it, for a try that turned out right. Counting first means a burst of
 * guesses sent at once is counted before any is answered.
 */
export function takeTry(
  what: Limited,
  address: string | null,
  now = Date.now(),
): { giveBack(): void } | null {
  if (address === null || local(address)) return { giveBack() {} };

  if (tries.size > SWEEP_ABOVE) {
    for (const [key, times] of tries) {
      if (times.every((time) => time <= now - LONGEST)) tries.delete(key);
    }
  }

  const { tries: allowed, minutes } = LIMITS[what];
  const key = `${what} ${address}`;
  const recent = (tries.get(key) ?? []).filter((time) => time > now - minutes * MINUTE);
  tries.set(key, recent);
  if (recent.length >= allowed) return null;
  recent.push(now);
  return {
    giveBack() {
      const times = tries.get(key);
      const at = times?.lastIndexOf(now) ?? -1;
      if (at >= 0) times!.splice(at, 1);
    },
  };
}

/** {@link takeTry} for a server action, which has no request to read. */
export async function takeActionTry(what: Limited) {
  return takeTry(what, addressOf(await headers()));
}

export function tooManyTries(what: Limited): string {
  return `Too many tries. Wait ${LIMITS[what].minutes} minutes and try again.`;
}
