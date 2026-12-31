// The program on the card, and the trial of a new version of it.
//
// `releases/<version>/` in the program folder holds one version each, and the
// link `current` names the one that runs. A version folder only appears whole,
// and the link moves in one rename, so a power cut leaves a whole version.
//
// A new version is on trial until it has checked in. `trial.json` names the
// last version that did, which is where the Pi returns to when this one does not
// within 10 minutes of reaching the server, or by the third start.
//
// A page may not run with no display connected, so while the new version has
// checked in but has none to show on, nothing is decided, and that time and
// that start do not count.

import { constants } from "node:fs";
import { lstat, open, readlink, rename, rm, symlink, type FileHandle } from "node:fs/promises";
import { basename, join } from "node:path";

import { isReleaseVersion } from "../../src/lib/releases/format";
import { createStore } from "../agent/store";

const TRIAL_MS = 10 * 60_000;
const TICK_MS = 10_000;
/** The start at which a version that has not checked in is given up. */
const LAST_BOOT = 3;
/** A note older than this says nothing about now: the player writes one a minute. */
const NOTE_SECONDS = 3 * 60;
/** How long the player has at the last start to say that there is no display. */
const LAST_BOOT_GRACE_MS = 3 * 60_000;
const PROBE_TIMEOUT_MS = 10_000;
/** No file of the player's read here is longer. */
const MAX_NOTE_BYTES = 64 * 1024;

export type Flush = (handle: FileHandle, path: string) => Promise<void>;
export type Run = (command: string, args: string[]) => Promise<unknown>;

export type Paths = {
  /** The program, owned by root. */
  appDir: string;
  /** The player's own folder. Nothing in it is trusted. */
  dataDir: string;
  /** What the helper remembers and answers, owned by root and read by all. */
  stateDir: string;
};

export type Trial = {
  version: string;
  /** The last version that checked in. */
  previous: string;
  /** Starts of the Pi since the switch. */
  boots: number;
  /** The start counted last. */
  bootId: string;
  /** The start last taken off the count, for having no display. */
  uncounted?: string;
  /**
   * The server, as the version before this one knew it. The new version cannot
   * change what counts as reaching it.
   */
  serverUrl: string | null;
};

export type TrialDeps = Paths & {
  bootId: string;
  /** Seconds since that start. */
  uptime: () => number;
  /** Whether a display is connected, or null when that cannot be told. */
  display: () => Promise<boolean | null>;
  flush: Flush;
  /** Milliseconds on a clock that never jumps, unlike the wall clock of a Pi 4. */
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  reachable: (server: string) => Promise<boolean>;
  run: Run;
};

/** Returns once the data is on the card. */
export const flushHandle: Flush = (handle) => handle.sync();

/** Flushes the names in a folder: a new or renamed file is not there before. */
export async function flushFolder(path: string, flush: Flush): Promise<void> {
  const handle = await open(path, "r");
  try {
    await flush(handle, path);
  } catch (err) {
    // Windows, where only the tests run, cannot flush a folder.
    if (process.platform !== "win32" || (err as NodeJS.ErrnoException).code !== "EPERM") throw err;
  } finally {
    await handle.close();
  }
}

/**
 * A file of the player's folder, which root must not be led out of: a link, a
 * pipe, a folder or a file that is too long is answered with null.
 */
export async function readUntrusted(path: string, maxBytes: number): Promise<Buffer | null> {
  let handle: FileHandle | null = null;
  try {
    if (!(await lstat(path)).isFile()) return null;
    // The flags hold should the file be swapped meanwhile. Windows has neither.
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    handle = await open(path, flags);
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) return null;
    const bytes = Buffer.alloc(info.size);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return bytes.subarray(0, length);
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/** The JSON object in a file of the player's folder, or null. */
async function readNote(path: string): Promise<Record<string, unknown> | null> {
  return parseObject(await readUntrusted(path, MAX_NOTE_BYTES));
}

export function parseObject(bytes: Buffer | null): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(bytes?.toString("utf8") ?? "null");
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function currentVersion(appDir: string): Promise<string | null> {
  const target = await readlink(join(appDir, "current")).catch(() => null);
  const version = target && basename(target);
  return isReleaseVersion(version) ? version : null;
}

export async function isWhole(appDir: string, version: string): Promise<boolean> {
  const agent = join(appDir, "releases", version, "agent.mjs");
  return lstat(agent).then((info) => info.isFile(), () => false);
}

/** Moves `current` to a version, in one rename. */
export async function switchTo(appDir: string, version: string, flush: Flush): Promise<void> {
  const link = join(appDir, "current");
  const next = `${link}.new`;
  await rm(next, { force: true });
  // Windows, where only the tests run, has junctions, which take a full path.
  const windows = process.platform === "win32";
  const target = join(windows ? appDir : "", "releases", version);
  await symlink(target, next, "junction");
  // Nor can it rename over one.
  if (windows) await rm(link, { force: true });
  await rename(next, link);
  await flushFolder(appDir, flush);
}

/** Writes a file of the helper's own, whole or not at all. */
export async function writeState(
  { stateDir }: Paths,
  name: string,
  value: unknown,
  flush: Flush,
): Promise<void> {
  await createStore(stateDir).writeJson(name, value);
  await flushFolder(stateDir, flush);
}

export async function removeState(
  { stateDir }: Paths,
  name: string,
  flush: Flush,
): Promise<void> {
  await rm(join(stateDir, name), { force: true });
  await flushFolder(stateDir, flush).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}

export async function readTrial({ stateDir }: Paths): Promise<Trial | null> {
  const trial = await createStore(stateDir).readJson<Partial<Trial>>("trial.json");
  if (!isReleaseVersion(trial?.version) || !isReleaseVersion(trial.previous)) return null;
  return {
    version: trial.version,
    previous: trial.previous,
    boots: typeof trial.boots === "number" ? trial.boots : 0,
    bootId: typeof trial.bootId === "string" ? trial.bootId : "",
    ...(typeof trial.uncounted === "string" && { uncounted: trial.uncounted }),
    serverUrl: typeof trial.serverUrl === "string" ? trial.serverUrl : null,
  };
}

/** The version that was last given up, or null. */
export async function failedVersion({ stateDir }: Paths): Promise<string | null> {
  const failed = await createStore(stateDir).readJson<{ version?: unknown }>("failed.json");
  return isReleaseVersion(failed?.version) ? failed.version : null;
}

/** Whether this version has checked in, as the player says it has. */
export async function isHealthy({ dataDir }: Paths, version: string): Promise<boolean> {
  return (await readNote(join(dataDir, "healthy.json")))?.version === version;
}

/** Whether the player has just said that this version has no display to show on. */
async function hasNoDisplay(
  { dataDir, bootId, uptime }: TrialDeps,
  version: string,
): Promise<boolean> {
  const note = await readNote(join(dataDir, "no-display.json"));
  if (note?.version !== version || note.boot !== bootId) return false;
  if (typeof note.uptime !== "number") return false;
  const age = uptime() - note.uptime;
  return age >= 0 && age <= NOTE_SECONDS;
}

/** The server the player enrolled at, or null. */
export async function enrolledServer({ dataDir }: Paths): Promise<string | null> {
  const url = (await readNote(join(dataDir, "identity.json")))?.serverUrl;
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
}

/**
 * Whether LyneSign answers. Only its own answer counts: a shop router or captive
 * portal answers anything with pages of its own.
 */
export async function serverReachable(
  server: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`${server.replace(/\/+$/, "")}/api/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body = (await res.json()) as { status?: unknown } | null;
    return res.status === 200 && body?.status === "ok";
  } catch {
    return false;
  }
}

/**
 * Run at each start of the Pi. Ends the trial once the new version has checked
 * in, or returns to the one before and restarts the Pi.
 */
export async function watchTrial(deps: TrialDeps): Promise<void> {
  let trial = await readTrial(deps);
  if (trial === null) return;
  const end = () => removeState(deps, "trial.json", deps.flush);

  const running = await currentVersion(deps.appDir);
  // Already returned, or the power was cut before the switch.
  if (running === null || running === trial.previous) return end();
  // The power can also be cut before a second switch, with the version before it
  // still on trial.
  if (running !== trial.version || trial.bootId !== deps.bootId) {
    const boots = trial.boots + (trial.bootId === deps.bootId ? 0 : 1);
    trial = { ...trial, version: running, boots, bootId: deps.bootId };
    await writeState(deps, "trial.json", trial, deps.flush);
  }
  const { version } = trial;

  const started = deps.now();
  let reachedFor = 0;
  let before: { at: number; reached: boolean } | null = null;
  for (;;) {
    const held = await hasNoDisplay(deps, version);
    if (!held && (await isHealthy(deps, version))) {
      console.log(`Version ${version} has checked in.`);
      return end();
    }
    // A failure already noted is a return that the power cut stopped.
    if ((await failedVersion(deps)) === version) return rollBack(deps, trial);

    if (held) {
      before = null;
      // This start says nothing about the version, so it is not counted.
      if (trial.uncounted !== deps.bootId) {
        const boots = Math.max(0, trial.boots - 1);
        trial = { ...trial, boots, uncounted: deps.bootId };
        await writeState(deps, "trial.json", trial, deps.flush);
      }
    } else {
      // With no display at the last start, the player is given time to say so.
      const lastBoot =
        trial.boots >= LAST_BOOT &&
        !(deps.now() - started < LAST_BOOT_GRACE_MS && (await deps.display()) === false);
      if (lastBoot || reachedFor >= TRIAL_MS) return rollBack(deps, trial);

      const server = trial.serverUrl ?? (await enrolledServer(deps));
      const reached = server !== null && (await deps.reachable(server));
      const at = deps.now();
      // Only the time between two answers counts.
      if (reached && before?.reached) reachedFor += at - before.at;
      before = { at, reached };
      if (reachedFor >= TRIAL_MS) continue;
    }

    await deps.sleep(TICK_MS);
    // Another install has a trial of its own, which starts with the next boot.
    if ((await readTrial(deps))?.version !== version) return;
  }
}

async function rollBack(deps: TrialDeps, { version, previous }: Trial): Promise<void> {
  // The server may have been slow to answer, and another install done meanwhile.
  if ((await readTrial(deps))?.version !== version) return;
  if (!(await isWhole(deps.appDir, previous))) {
    console.error(`Version ${version} stays: ${previous} is not on the card.`);
    return removeState(deps, "trial.json", deps.flush);
  }
  console.error(`Version ${version} did not check in. Returning to ${previous}.`);
  // Noted first, so that a cut after any step leads back here or to an ended trial.
  await writeState(deps, "failed.json", { version }, deps.flush);
  await switchTo(deps.appDir, previous, deps.flush);
  await removeState(deps, "trial.json", deps.flush);
  await deps.run("systemctl", ["reboot"]);
}
