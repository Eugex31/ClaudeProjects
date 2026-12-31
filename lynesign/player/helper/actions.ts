// The only four things done as root for the player: install a release LyneSign
// signed, set the time zone, join a Wi-Fi network and restart the Pi.
//
// The player runs as a user of its own and writes these requests, so every name,
// field and file of them is treated as untrusted. A release is checked here
// against the key on the card, whatever the player says about it. Commands run
// without a shell.

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import { openRelease, type ReleaseContents } from "../../src/lib/releases/format";
import {
  currentVersion,
  enrolledServer,
  failedVersion,
  flushFolder,
  isHealthy,
  isWhole,
  parseObject,
  readTrial,
  readUntrusted,
  removeState,
  switchTo,
  writeState,
  type Flush,
  type Paths,
  type Run,
} from "./trial";

const RELEASE_FILE = /^(\d{8}\.\d{4})\.lsrelease$/;
const MAX_RELEASE_BYTES = 100 * 1024 * 1024;
const MAX_REQUEST_BYTES = 64 * 1024;
/** An older request is not acted on: nobody still waits for it. */
const MAX_AGE_SECONDS = 15 * 60;
const ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;
const CONTROL = /[\x00-\x1f\x7f]/;
/** What nmcli takes as an option of its own, wherever it stands. */
const NMCLI_OPTIONS = ["ask", "show-secrets"];

export type HelperDeps = Paths & {
  zoneinfoDir: string;
  /** Which start of the Pi this is. */
  bootId: string;
  /** Seconds since that start. */
  uptime: () => number;
  run: Run;
  flush: Flush;
};

type Outcome = { ok: boolean; reboot?: boolean };
type Folder = { path: string; close: () => Promise<void> };

/**
 * Does what one request asks, leaves the answer in `result.json` and then
 * restarts the Pi when that is part of it.
 */
export async function runRequest(
  request: unknown,
  deps: HelperDeps,
): Promise<{ rebooting: boolean }> {
  const { id, ...fields } = (request ?? {}) as Record<string, unknown>;
  let outcome: Outcome = { ok: false };
  try {
    outcome = await act(fields, deps);
  } catch (err) {
    // The message of a command that failed can hold the Wi-Fi password.
    const { code, message } = err as NodeJS.ErrnoException;
    const why = fields.action === "wifi" ? (code ?? "no code") : message;
    console.error(`The request to ${String(fields.action)} failed. ${why}`);
  }
  try {
    await mkdir(deps.stateDir, { recursive: true });
    await writeState(deps, "result.json", { id: String(id), ok: outcome.ok }, deps.flush);
  } catch (err) {
    console.error("The answer could not be written.", err);
  }
  if (!outcome.reboot) return { rebooting: false };
  await deps.run("systemctl", ["reboot"]);
  return { rebooting: true };
}

async function act(request: Record<string, unknown>, deps: HelperDeps): Promise<Outcome> {
  switch (request.action) {
    case "install":
      return install(request.file, deps);
    case "timezone":
      return setTimeZone(request.zone, deps);
    case "wifi":
      return joinNetwork(request.ssid, request.password, deps);
    case "reboot":
      return { ok: true, reboot: true };
    default:
      return refuse("it asks for something the helper does not do");
  }
}

function refuse(why: string): Outcome {
  console.error(`A request was refused: ${why}.`);
  return { ok: false };
}

async function setTimeZone(zone: unknown, deps: HelperDeps): Promise<Outcome> {
  const known =
    typeof zone === "string" &&
    ZONE.test(zone) &&
    (await stat(join(deps.zoneinfoDir, zone)).then((info) => info.isFile(), () => false));
  if (!known) return refuse("that is not a time zone");
  await deps.run("timedatectl", ["set-timezone", zone]);
  return { ok: true };
}

async function joinNetwork(
  ssid: unknown,
  password: unknown,
  deps: HelperDeps,
): Promise<Outcome> {
  const named =
    typeof ssid === "string" &&
    ssid !== "" &&
    Buffer.byteLength(ssid) <= 32 &&
    !CONTROL.test(ssid) &&
    !ssid.startsWith("-");
  if (!named) return refuse("that is not a network name");

  // Empty for an open network.
  const keyed =
    typeof password === "string" &&
    !CONTROL.test(password) &&
    (password === "" || (password.length >= 8 && password.length <= 64)) &&
    !readsAsOption(password);
  if (!keyed) return refuse("that is not a network password");

  const args = ["device", "wifi", "connect", ssid];
  const before = await wifiProfiles(deps.run);
  try {
    await deps.run("nmcli", password === "" ? args : [...args, "password", password]);
  } catch (err) {
    await removeNewProfiles(before, deps.run);
    throw err;
  }
  return { ok: true };
}

/** The ids of the Wi-Fi connections saved on the Pi, or null when they cannot be listed. */
async function wifiProfiles(run: Run): Promise<string[] | null> {
  try {
    const listed = await run("nmcli", ["-t", "-f", "UUID,TYPE", "connection", "show"]);
    return (listed as { stdout: string }).stdout.split("\n").flatMap((line) => {
      const [uuid, type] = line.split(":");
      return type === "802-11-wireless" ? [uuid] : [];
    });
  } catch {
    console.error("The saved networks could not be listed.");
    return null;
  }
}

/**
 * Deletes what a failed attempt to join saved, which the next attempt would
 * reuse. A connection that was there before is never touched.
 */
async function removeNewProfiles(before: string[] | null, run: Run): Promise<void> {
  // Without the first list, an old connection cannot be told from a new one.
  if (before === null) return;
  for (const uuid of (await wifiProfiles(run)) ?? []) {
    if (before.includes(uuid)) continue;
    // The attempt has failed either way.
    await run("nmcli", ["connection", "delete", "uuid", uuid]).catch(() =>
      console.error("The connection of a failed attempt could not be removed."),
    );
  }
}

function readsAsOption(value: string): boolean {
  const name = /^--?(.+)$/.exec(value)?.[1];
  return name !== undefined && NMCLI_OPTIONS.some((option) => option.startsWith(name));
}

// --- Installing ---------------------------------------------------------------

async function install(file: unknown, deps: HelperDeps): Promise<Outcome> {
  // A bare name, so that nothing outside `incoming/` can be named.
  const version = typeof file === "string" ? RELEASE_FILE.exec(file)?.[1] : undefined;
  if (version === undefined) return refuse("that is not the name of a release");

  const incoming = await openFolder(join(deps.dataDir, "incoming"));
  const path = incoming && join(incoming.path, file as string);
  try {
    const current = await currentVersion(deps.appDir);
    if (version === current) return { ok: true };

    // The version to return to is the last one that checked in.
    const trial = await readTrial(deps);
    let proven = current;
    if (trial && current !== null && current !== trial.previous) {
      const unproven = !(await isHealthy(deps, current));
      if (unproven && (await isWhole(deps.appDir, trial.previous))) proven = trial.previous;
    }

    if (version === proven && (await isWhole(deps.appDir, version))) {
      // It has checked in before, so it needs neither writing again nor a trial.
      await switchTo(deps.appDir, version, deps.flush);
      await removeState(deps, "trial.json", deps.flush);
      return { ok: true, reboot: true };
    }

    const bytes = path && (await readUntrusted(path, MAX_RELEASE_BYTES));
    if (!bytes) return refuse("the release is not there");
    const release = await verify(bytes, version, deps);
    if (release === null) return { ok: false };

    await prune(deps.appDir, [current, proven]);
    await unpack(release, deps);
    await startTrial(version, proven, deps);
    await switchTo(deps.appDir, version, deps.flush);
    // The new version is in place, so a failure here must not stop the restart.
    await prune(deps.appDir, [version, proven]).catch((err) =>
      console.error("Deleting old releases failed.", err),
    );
    return { ok: true, reboot: true };
  } finally {
    // Read or refused, it is of no more use. The player downloads it again if need be.
    if (path) await rm(path, { force: true }).catch(() => {});
    await incoming?.close();
  }
}

/** The release, or null for one that is refused, which is noted as failed. */
async function verify(
  bytes: Buffer,
  version: string,
  deps: HelperDeps,
): Promise<ReleaseContents | null> {
  // A key that cannot be read says nothing about the release.
  const publicKey = await readFile(join(deps.appDir, "release-key.pub"), "utf8");
  try {
    const release = openRelease(bytes, publicKey);
    if (release.version !== version) throw new Error(`It is version ${release.version}.`);
    return release;
  } catch (err) {
    console.error(`Release ${version} was refused. ${(err as Error).message}`);
    await mkdir(deps.stateDir, { recursive: true });
    await writeState(deps, "failed.json", { version }, deps.flush);
    return null;
  }
}

/** Writes a version beside the others. Its folder appears only when it is whole. */
async function unpack({ version, files }: ReleaseContents, deps: HelperDeps): Promise<void> {
  const releases = join(deps.appDir, "releases");
  const folder = join(releases, version);
  const fresh = `${folder}.new`;
  await rm(fresh, { recursive: true, force: true });

  const folders = new Set([releases, fresh]);
  for (const { path, mode, data } of files) {
    const target = join(fresh, ...path.split("/"));
    for (let dir = dirname(target); dir !== fresh; dir = dirname(dir)) folders.add(dir);
    await mkdir(dirname(target), { recursive: true });
    const handle = await open(target, "wx");
    try {
      await handle.writeFile(data);
      // Readable by the player and the desktop, and writable by root alone.
      await handle.chmod((mode & 0o755) | 0o644);
      await deps.flush(handle, target);
    } finally {
      await handle.close();
    }
  }
  // Deepest first, so that each is flushed with what is in it.
  for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
    await chmod(dir, 0o755);
    await flushFolder(dir, deps.flush);
  }

  await rm(folder, { recursive: true, force: true });
  await rename(fresh, folder);
  await flushFolder(releases, deps.flush);
}

/** Puts the way back on the card, before the new version can run. */
async function startTrial(
  version: string,
  previous: string | null,
  deps: HelperDeps,
): Promise<void> {
  await mkdir(deps.stateDir, { recursive: true });
  if (previous === null) await removeState(deps, "trial.json", deps.flush);
  else {
    const serverUrl = await enrolledServer(deps);
    const trial = { version, previous, boots: 0, bootId: deps.bootId, serverUrl };
    await writeState(deps, "trial.json", trial, deps.flush);
  }
  // Left from an earlier time this version ran, it would end the trial at once.
  await rm(join(deps.dataDir, "healthy.json"), { force: true });
  await flushFolder(deps.dataDir, deps.flush);
  if ((await failedVersion(deps)) === version) {
    await removeState(deps, "failed.json", deps.flush);
  }
}

/** Nothing is deleted unless both versions to keep are known. */
async function prune(appDir: string, keep: (string | null)[]): Promise<void> {
  if (keep.includes(null)) return;
  const releases = join(appDir, "releases");
  for (const name of await readdir(releases).catch(() => [])) {
    if (!keep.includes(name)) await rm(join(releases, name), { recursive: true, force: true });
  }
}

// --- The requests -------------------------------------------------------------

/**
 * A folder of the player's, held so that it cannot be swapped for a link while
 * root works in it. A link or a file in its place is removed.
 */
async function openFolder(path: string): Promise<Folder | null> {
  const info = await lstat(path).catch(() => null);
  if (info === null) return null;
  if (!info.isDirectory()) {
    await unlink(path);
    return null;
  }
  // Only Linux names an open folder by a path. The tests also run elsewhere.
  if (process.platform !== "linux") return { path, close: async () => {} };
  const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const handle = await open(path, flags);
  return { path: `/proc/self/fd/${handle.fd}`, close: () => handle.close() };
}

/**
 * Takes a request away, so that it is acted on once at most. A folder is moved
 * aside rather than emptied: root deletes nothing it has not looked at.
 */
async function take(path: string): Promise<boolean> {
  try {
    if ((await lstat(path)).isDirectory()) await rename(path, `${path}.${randomUUID()}.bad`);
    else await unlink(path);
    return true;
  } catch (err) {
    console.error("A request could not be removed, so it is not acted on.", err);
    return false;
  }
}

type Made = { boot?: unknown; uptime?: unknown } | undefined;

/** A request of an earlier start must not restart the Pi again, or anything else. */
function isStale(made: Made, deps: HelperDeps): boolean {
  if (made?.boot !== deps.bootId || typeof made.uptime !== "number") return true;
  const age = deps.uptime() - made.uptime;
  return !(age >= 0 && age <= MAX_AGE_SECONDS);
}

/** Acts on the requests that are waiting, oldest first. */
export async function runRequests(deps: HelperDeps): Promise<void> {
  const folder = await openFolder(join(deps.dataDir, "requests"));
  if (folder === null) return;
  try {
    const names = (await readdir(folder.path)).filter((name) => name.endsWith(".json")).sort();
    const found: { path: string; request: Record<string, unknown>; uptime: number }[] = [];
    for (const name of names) {
      const path = join(folder.path, name);
      const request = parseObject(await readUntrusted(path, MAX_REQUEST_BYTES));
      if (request === null) await take(path);
      else found.push({ path, request, uptime: Number((request.made as Made)?.uptime) || 0 });
    }

    // By the clock that never jumps. The sort keeps the order of the names for a tie.
    for (const { path, request } of found.sort((a, b) => a.uptime - b.uptime)) {
      const { made, ...asked } = request;
      if (!(await take(path))) continue;
      if (isStale(made as Made, deps)) {
        console.error("A request left over from earlier was dropped.");
        continue;
      }
      // What is left is for after the restart, which drops it.
      if ((await runRequest(asked, deps)).rebooting) return;
    }
  } finally {
    await folder.close();
  }
}
