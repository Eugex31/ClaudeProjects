// What a Pi LyneSign owns does on top of playing: it enrols with a license code,
// which gives it a key of its own, then checks in with that key to learn which
// screen to play and what to do. A player that was never enrolled does none of
// this and pairs with a screen code.

import { randomUUID } from "node:crypto";
import { access, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { isIP } from "node:net";
import { uptime as systemUptime } from "node:os";
import { join } from "node:path";

import type { CheckInReply, DeviceReport } from "../../src/lib/devices/types";
import { normalizeCode } from "../../src/lib/pairing";
import { isReleaseVersion } from "../../src/lib/releases/format";
import type { HelperRequest, NoDisplayNote, PlayerState } from "../shared/protocol";
import { ALREADY_PAIRED, type createAgent } from "./agent";
import { readBootId } from "./report";
import {
  createServerClient,
  TOO_MANY_TRIES,
} from "./server-client";
import { createStore } from "./store";

/** Holds the Pi's key. Unpairing never removes it. */
const IDENTITY = "identity.json";
/** Read by the helper, which undoes a new version that never writes it. */
const HEALTHY = "healthy.json";
/**
 * Read by the helper, which waits with its verdict while this is fresh. Also
 * written while the screen sleeps.
 */
const NO_DISPLAY = "no-display.json";
/** How long the helper has to install before the same version is fetched again. */
const INSTALL_MS = 10 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const MAX_RELEASE_BYTES = 100 * 1024 * 1024;
const NOT_REACHED = "The server could not be reached. Check the address and the network.";
/** What pair() answers once enrolled. */
export const MANAGED =
  "This player gets its screen from LyneSign. A pairing code cannot be used on it.";

type Identity = { serverUrl: string; deviceKey: string };
type Result = { ok: true } | { error: string };

export function createFleet(deps: {
  agent: ReturnType<typeof createAgent>;
  store: ReturnType<typeof createStore>;
  dataDir: string;
  /** Where the root helper says what it has done. */
  helperDir: string;
  /** Milliseconds on a clock that never jumps. */
  uptime?: () => number;
  fetch: typeof fetch;
  /** Null when the computer has none, and then it cannot be enrolled. */
  serial: string | null;
  /** The server address the program was built with, or empty. */
  builtInUrl: string;
  report: () => Promise<Omit<DeviceReport, "screenId" | "failedVersion">>;
  /** The time zone the system is set to. */
  timeZone: () => Promise<string | null>;
  /** Whether a display is connected, or null when that cannot be told. */
  display: () => Promise<boolean | null>;
  /** Whether a cable or Wi-Fi has given the Pi an address. */
  connected: () => boolean;
  /** Ends the program. The system starts it again. */
  exit: () => void;
}) {
  const { agent, store } = deps;
  const uptime = deps.uptime ?? (() => performance.now());

  let identity: Identity | null = null;
  /** LyneSign has said that it does not accept the key. */
  let refused = false;
  /** The last request to LyneSign got an answer from it. */
  let online = false;
  /** A code is being sent, so no other may be. */
  let submitting = false;
  let checking: Promise<void> | null = null;
  /** What the log last said about a check-in that did not work. */
  let complaint: string | null = null;
  /** The time zone last asked for, so that it is asked for once. */
  let askedZone: string | null = null;
  /** This run has told the helper that it works. */
  let saidHealthy = false;
  let fetching = false;
  /** The release last asked for, and when. */
  let lastAsked: { version: string; at: number } | null = null;

  const addressFor = (typed: string) =>
    typed.trim() || identity?.serverUrl || agent.serverUrl() || deps.builtInUrl;

  async function once(task: () => Promise<Result>): Promise<Result> {
    if (submitting) return { error: ALREADY_PAIRED };
    submitting = true;
    try {
      return await task();
    } finally {
      submitting = false;
    }
  }

  async function enrol(address: string, code: string): Promise<Result> {
    const server = addressFor(address);
    if (server === "") return { error: "Enter the server address." };
    if (!isSafeAddress(server)) {
      return { error: "Use an https:// address. http:// works only on a local network." };
    }
    if (deps.serial === null) {
      return { error: "This computer has no serial number, so it cannot use a license code." };
    }

    // The token of the screen it plays, so that it keeps it.
    const token = agent.screen()?.token ?? null;
    const result = await createServerClient(server, deps.fetch).enrol(
      normalizeCode(code),
      deps.serial,
      token,
    );
    if (result.kind === "rejected") return { error: "That license code was not recognized." };
    if (result.kind === "unreachable" && result.limited) return { error: TOO_MANY_TRIES };
    if (result.kind !== "ok") return { error: NOT_REACHED };

    const next = { serverUrl: server, deviceKey: result.data.deviceKey };
    await store.writeJson(IDENTITY, next);
    identity = next;
    refused = false;
    online = true;

    // The screen it plays is now asked for at this address too, which is https.
    const screen = agent.screen();
    if (screen) {
      try {
        await agent.adopt(server, {
          screenId: screen.screenId,
          deviceToken: screen.token,
          pollIntervalSeconds: agent.pollSeconds(),
        });
      } catch (err) {
        console.error("Saving the server address failed.", err);
      }
    }
    return { ok: true };
  }

  function complain(message: string | null): void {
    if (message !== null && message !== complaint) console.error(message);
    complaint = message;
  }

  /** The version the helper gave up on. Null when none, or nothing can be read. */
  async function readFailedVersion(): Promise<string | null> {
    try {
      const failed = await createStore(deps.helperDir).readJson<{ version?: unknown }>(
        "failed.json",
      );
      return isReleaseVersion(failed?.version) ? failed.version : null;
    } catch (err) {
      console.error("Reading what the helper gave up on failed.", err);
      return null;
    }
  }

  /** Downloads a release for the helper to install, unless that is under way. */
  async function install({ version, url }: { version: string; url: string }): Promise<void> {
    const name = `${version}.lsrelease`;
    if (fetching) return;
    if (lastAsked?.version === version && uptime() - lastAsked.at < INSTALL_MS) return;
    fetching = true;
    try {
      if (await isWaiting(deps.dataDir, name)) return;
      await download(url, join(deps.dataDir, "incoming"), name);
      await requestHelper(deps.dataDir, { id: newRequestId(), action: "install", file: name });
      lastAsked = { version, at: uptime() };
    } finally {
      fetching = false;
    }
  }

  /** Puts the file in the folder whole, and nothing else. */
  async function download(url: string, folder: string, name: string): Promise<void> {
    await mkdir(folder, { recursive: true });
    for (const old of await readdir(folder)) {
      await rm(join(folder, old), { recursive: true, force: true });
    }
    const res = await deps.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok || !res.body) throw new Error(`The file store answered ${res.status}.`);

    const partial = join(folder, `${name}.tmp`);
    const handle = await open(partial, "w");
    const reader = res.body.getReader();
    try {
      let size = 0;
      // A body that is cut short throws.
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        size += part.value.byteLength;
        if (size > MAX_RELEASE_BYTES) throw new Error("The release is too large.");
        await handle.writeFile(part.value);
      }
      await handle.sync();
    } catch (err) {
      await rm(partial, { force: true });
      throw err;
    } finally {
      await reader.cancel().catch(() => {});
      await handle.close();
    }
    await rename(partial, join(folder, name));
  }

  /** Acts on a reply. The screen comes first: its token is on the card before any command. */
  async function obey(
    server: string,
    reply: CheckInReply,
    failed: string | null,
  ): Promise<void> {
    const { screen, timeZone, command, release } = reply;
    if (screen.kind === "use") {
      await agent.adopt(server, screen);
      agent.syncOnce().catch((err) => console.error("Checking in failed.", err));
      agent.heartbeatOnce().catch((err) => console.error("Sending the heartbeat failed.", err));
    } else if (screen.kind === "none") {
      await agent.drop();
    }

    // A command has left the server by now, so a failure here must not lose it.
    if (timeZone && timeZone !== askedZone) {
      try {
        await askForZone(timeZone);
      } catch (err) {
        console.error("Setting the time zone failed.", err);
      }
    }

    if (command === "restart-player") deps.exit();
    else if (command === "reboot") {
      await requestHelper(deps.dataDir, { id: newRequestId(), action: "reboot" });
    } else if (isRelease(release) && release.version !== failed) {
      // With a command the next check-in offers it again. Not waited for, so that
      // a slow download does not make the Pi look offline.
      install(release).catch((err: Error) => {
        // Only the message, without the link: it holds a key to the file store.
        const why = err.message.replaceAll(release.url, "the link");
        console.error(`Downloading release ${release.version} failed. ${why}`);
      });
    }
  }

  /** Asks the helper for the zone, unless the Pi is on it. */
  async function askForZone(zone: string): Promise<void> {
    if (zone === (await deps.timeZone())) return;
    await requestHelper(deps.dataDir, { id: newRequestId(), action: "timezone", zone });
    askedZone = zone;
  }

  /** A power cut while a request was being written can leave a password in half a file. */
  async function removeUnfinishedRequests(): Promise<void> {
    const folder = join(deps.dataDir, "requests");
    try {
      for (const name of await readdir(folder).catch(() => [])) {
        if (name.endsWith(".tmp")) await rm(join(folder, name), { force: true });
      }
    } catch (err) {
      console.error("Removing an unfinished request failed.", err);
    }
  }

  async function checkIn(asked: Identity): Promise<void> {
    const hardware = await deps.report();
    const failedVersion = await readFailedVersion();
    const display = await deps.display();
    // With no display, or asleep, the page proves nothing, however long it runs.
    const unseen = display === false || agent.power() === "sleep";
    if (unseen) agent.restartPageRun();
    else {
      await store
        .remove(NO_DISPLAY)
        .catch((err) => console.error("Removing the note of no display failed.", err));
    }
    const result = await createServerClient(asked.serverUrl, deps.fetch).checkIn(
      asked.deviceKey,
      // Asked last, and of the live session: a token the server has refused is
      // gone from it, and the server then answers with a new one.
      { ...hardware, screenId: agent.screen()?.screenId ?? null, failedVersion },
    );
    // Enrolled again meanwhile: this answer is about the old key.
    if (identity !== asked) return;

    // Another kind of answer can come from a network that is not the internet.
    online = result.kind === "ok" || result.kind === "unpaired";
    if (result.kind === "ok") {
      refused = false;
      complain(null);
      // Before obeying, which can end the program.
      if (unseen) await sayNoDisplay(hardware.playerVersion);
      else await sayHealthy(hardware.playerVersion);
      await obey(asked.serverUrl, result.data, failedVersion);
    } else if (result.kind === "unpaired") {
      refused = true;
      complain("The server does not accept this player's key.");
    } else if (result.kind === "rejected") {
      complain(`The server rejected the check-in with status ${result.status}.`);
    } else {
      // The agent logs the connection only for its own requests, which a Pi with
      // no screen does not make, and which can work while this one does not.
      complain(
        "The check-in got no reply: the server could not be reached, or did not answer with one.",
      );
    }
  }

  /** This version has checked in, and nothing it shows can be seen. */
  async function sayNoDisplay(version: string): Promise<void> {
    const note: NoDisplayNote = { version, ...(await now()) };
    await store
      .writeJson(NO_DISPLAY, note)
      .catch((err) => console.error("Saving that there is no display failed.", err));
  }

  /** Once a run: this version has checked in, and its page works. */
  async function sayHealthy(version: string): Promise<void> {
    if (saidHealthy || !agent.pageProven()) return;
    try {
      await store.writeJson(HEALTHY, { version });
      saidHealthy = true;
    } catch (err) {
      console.error("Saving that the player works failed.", err);
    }
  }

  return {
    /**
     * Restores the key, and removes a request left half written. Call once,
     * before the rest. A key that cannot be read must not stop the screen: the
     * player carries on as not enrolled, the file is left as it is, and the next
     * start tries again.
     */
    async load(): Promise<void> {
      await removeUnfinishedRequests();
      const saved = await store.readJson<Partial<Identity>>(IDENTITY).catch((err) => {
        console.error("Reading the license failed.", err);
        return null;
      });
      if (typeof saved?.serverUrl === "string" && typeof saved.deviceKey === "string") {
        identity = { serverUrl: saved.serverUrl, deviceKey: saved.deviceKey };
      }
    },

    enrolled(): boolean {
      return identity !== null;
    },

    /** Exchanges a license code for the Pi's key. */
    enrol(address: string, code: string): Promise<Result> {
      return once(() => enrol(address, code));
    },

    /** Pairs with a screen code, which only a player that is not enrolled may do. */
    async pair(address: string, code: string): Promise<Result> {
      if (identity !== null) return { error: MANAGED };
      return once(() => agent.pair(addressFor(address), code));
    },

    /** Reports to LyneSign and does what it answers. Nothing until enrolled. */
    async checkInOnce(): Promise<void> {
      if (identity === null) return;
      checking ??= checkIn(identity).finally(() => (checking = null));
      await checking;
    },

    /** What the page is to show. */
    state(): PlayerState {
      const state = agent.state();
      if (state.status === "ready") return state;
      const serial = deps.serial ?? "";
      const connected = deps.connected();
      if (identity !== null) return { status: "waiting", serial, connected, refused, online };
      const serverUrl = state.serverUrl || deps.builtInUrl;
      return { status: "unpaired", serverUrl, serial, connected };
    },
  };
}

let requestCount = 0;

/** An id whose order is the order the requests were made in. */
export function newRequestId(): string {
  const number = String(++requestCount).padStart(6, "0");
  return `${String(Date.now()).padStart(15, "0")}-${number}-${randomUUID().slice(0, 8)}`;
}

/** This start of the Pi and the seconds since it, by which the helper tells old from new. */
async function now(): Promise<{ boot: string; uptime: number }> {
  return { boot: await readBootId("/"), uptime: systemUptime() };
}

/** Leaves a request for the root helper, whole or not at all. */
export async function requestHelper(dataDir: string, request: HelperRequest): Promise<void> {
  const made = await now();
  await createStore(join(dataDir, "requests")).writeJson(`${request.id}.json`, {
    ...request,
    made,
  });
}

/** Whether the helper has yet to take a request to install this file. */
async function isWaiting(dataDir: string, file: string): Promise<boolean> {
  const folder = join(dataDir, "requests");
  const names = await readdir(folder).catch(() => []);
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    const request = await createStore(folder)
      .readJson<{ action?: unknown; file?: unknown }>(name)
      .catch(() => null);
    if (request?.action !== "install" || request.file !== file) continue;
    // A request whose release is gone would be refused, so it is made again.
    const there = await access(join(dataDir, "incoming", file)).then(
      () => true,
      () => false,
    );
    if (there) return true;
  }
  return false;
}

function isRelease(release: unknown): release is { version: string; url: string } {
  const { version, url } = (release ?? {}) as { version?: unknown; url?: unknown };
  return isReleaseVersion(version) && typeof url === "string";
}

/** Whether an enrolled Pi may talk to this address: https, or http that stays local. */
function isSafeAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (isIP(host) === 6) return host === "::1" || /^(f[cd]|fe[89ab])[0-9a-f]{0,2}:/.test(host);
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local");
}
