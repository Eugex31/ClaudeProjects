/** The trial of a new version: it stays when it checks in, and is undone when it does not. */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  currentVersion,
  flushHandle,
  serverReachable,
  switchTo,
  watchTrial,
  type Trial,
  type TrialDeps,
} from "./trial";

const OLD = "20261201.0900";
const NEW = "20261230.1200";
const NEWER = "20270102.0900";
const SERVER = "https://signs.test";
const MINUTE = 60_000;
const REBOOT = ["systemctl", "reboot"];

let dir: string;
let appDir: string;
let dataDir: string;
let stateDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-trial-"));
  appDir = join(dir, "app");
  dataDir = join(dir, "data");
  stateDir = join(dir, "state");
  await mkdir(dataDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  await release(OLD);
  await release(NEW);
  await switchTo(appDir, NEW, flushHandle);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function release(version: string) {
  const folder = join(appDir, "releases", version);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "agent.mjs"), version);
}

const put = (folder: string, name: string, value: unknown) =>
  writeFile(join(folder, name), JSON.stringify(value));

const onTrial = (over: Partial<Trial> = {}) =>
  put(stateDir, "trial.json", {
    version: NEW,
    previous: OLD,
    boots: 0,
    bootId: "install-boot",
    serverUrl: SERVER,
    ...over,
  });

const state = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(join(stateDir, name), "utf8").catch(() => "null"));
const healthy = (version = NEW) => put(dataDir, "healthy.json", { version });
/** The player saying that it checked in with no display connected. A start is at 5 s. */
const noDisplayNote = (over: { version?: string; boot?: string; uptime?: number } = {}) =>
  put(dataDir, "no-display.json", { version: NEW, boot: "boot-1", uptime: 5, ...over });
const current = () => currentVersion(appDir);

/** A start of the Pi, on a clock that moves only while the helper sleeps. */
function boot(
  bootId = "boot-1",
  options: {
    reachable?: (minutes: number) => boolean | Promise<boolean>;
    /** Runs as time passes, and may change what is on the card. */
    at?: (minutes: number) => Promise<void> | void;
    /** Stops the watch, as turning the Pi off would. */
    offAfter?: number;
    /** When the TV is off or unplugged. Not given: that cannot be told. */
    tvOff?: (minutes: number) => boolean;
    /** The version never checks in, so it says nothing about the TV. */
    silent?: boolean;
  } = {},
) {
  let time = 5_000;
  const started = time;
  const minutes = () => (time - started) / MINUTE;
  const commands: string[][] = [];
  const asked: string[] = [];
  const deps: TrialDeps = {
    appDir,
    dataDir,
    stateDir,
    bootId,
    flush: flushHandle,
    uptime: () => time / 1000,
    display: async () => (options.tvOff ? !options.tvOff(minutes()) : null),
    now: () => time,
    sleep: async (ms) => {
      time += ms;
      if (minutes() > (options.offAfter ?? 600)) throw new Error("power off");
      await options.at?.(minutes());
      // What the player does at each check-in.
      if (!options.tvOff || options.silent) return;
      if (options.tvOff(minutes())) await noDisplayNote({ boot: bootId, uptime: time / 1000 });
      else await rm(join(dataDir, "no-display.json"), { force: true });
    },
    reachable: async (server) => {
      asked.push(server);
      return (await options.reachable?.(minutes())) ?? true;
    },
    run: async (command, args) => {
      commands.push([command, ...args]);
    },
  };
  return {
    commands,
    asked,
    minutes,
    watch: () =>
      watchTrial(deps).catch((err: Error) => {
        if (err.message !== "power off") throw err;
      }),
  };
}

/** The new version is gone, and LyneSign will be told. */
async function expectRolledBack(commands: string[][]) {
  expect(await current()).toBe(OLD);
  expect(await state("failed.json")).toEqual({ version: NEW });
  expect(await state("trial.json")).toBeNull();
  expect(commands).toEqual([REBOOT]);
}

async function expectKept(commands: string[][]) {
  expect(await current()).toBe(NEW);
  expect(await state("failed.json")).toBeNull();
  expect(await state("trial.json")).toBeNull();
  expect(commands).toEqual([]);
}

describe("a new version on trial", () => {
  it("does nothing when there is no trial", async () => {
    const pi = boot();

    await pi.watch();

    expect(pi.asked).toEqual([]);
    expect(pi.commands).toEqual([]);
    expect(await current()).toBe(NEW);
  });

  it("stays when it checks in within 10 minutes of reaching the server", async () => {
    await onTrial();
    const pi = boot("boot-1", {
      at: async (minutes) => {
        if (minutes > 9) await healthy();
      },
    });

    await pi.watch();

    await expectKept(pi.commands);
    expect(pi.asked[0]).toBe(SERVER);
  });

  it("is not satisfied by the check-in of another version", async () => {
    await onTrial();
    await healthy(OLD);
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
  });

  it("is undone after 10 minutes with the server reachable", async () => {
    await onTrial();
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeGreaterThanOrEqual(10);
    expect(pi.minutes()).toBeLessThan(11);
  });

  it("does not count the time the server cannot be reached", async () => {
    await onTrial();
    // Hours without it, then reachable for every other quarter of an hour of 6 minutes.
    const reachable = (m: number) => m > 180 && m % 15 < 6;
    const pi = boot("boot-1", { reachable });

    await pi.watch();

    await expectRolledBack(pi.commands);
    // 180 to 186 gives 6 minutes, and 195 to 199 the other 4.
    expect(pi.minutes()).toBeGreaterThan(198);
    expect(pi.minutes()).toBeLessThan(201);
  });

  it("stays for as long as the server is never reached", async () => {
    await onTrial();
    // Six times as long as a trial. Each tick reads the card, so more is slow.
    const pi = boot("boot-1", { reachable: () => false, offAfter: 60 });

    await pi.watch();

    expect(await current()).toBe(NEW);
    expect(await state("trial.json")).toMatchObject({ version: NEW, boots: 1 });
    expect(pi.commands).toEqual([]);
  });

  it("is undone at the third start without a check-in, reachable or not", async () => {
    await onTrial();
    const off = { reachable: () => false, offAfter: 1 };

    await boot("boot-1", off).watch();
    // The watch starting again in the same boot is not another boot.
    await boot("boot-1", off).watch();
    await boot("boot-1", off).watch();
    await boot("boot-2", off).watch();
    expect(await state("trial.json")).toMatchObject({ boots: 2 });
    expect(await current()).toBe(NEW);

    const third = boot("boot-3", off);
    await third.watch();

    await expectRolledBack(third.commands);
    expect(third.minutes()).toBe(0);
  });

  it("stays at the third start when it has checked in", async () => {
    await onTrial({ boots: 2 });
    await healthy();
    const pi = boot("boot-3");

    await pi.watch();

    await expectKept(pi.commands);
  });

  it("ends without a failure when the power was cut before the switch", async () => {
    await onTrial();
    await switchTo(appDir, OLD, flushHandle);
    const pi = boot();

    await pi.watch();

    expect(await current()).toBe(OLD);
    expect(await state("trial.json")).toBeNull();
    expect(await state("failed.json")).toBeNull();
    expect(pi.commands).toEqual([]);
  });

  it("watches what runs when the power was cut before a second switch", async () => {
    // NEW was on trial and NEWER was about to take its place.
    await onTrial({ version: NEWER });
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
  });

  it("finishes a return that the power cut stopped", async () => {
    await onTrial();
    await put(stateDir, "failed.json", { version: NEW });
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBe(0);
  });

  it("restarts nothing on the start after a return", async () => {
    await onTrial();
    await boot("boot-1").watch();

    const next = boot("boot-2");
    await next.watch();

    expect(next.commands).toEqual([]);
    expect(await current()).toBe(OLD);
  });

  it("stays where it is when there is nothing whole to return to", async () => {
    await onTrial();
    await rm(join(appDir, "releases", OLD), { recursive: true });
    const pi = boot();

    await pi.watch();

    expect(await current()).toBe(NEW);
    expect(await state("trial.json")).toBeNull();
    expect(pi.commands).toEqual([]);
  });

  it("asks the address the player enrolled at when the trial has none", async () => {
    await onTrial({ serverUrl: null });
    await put(dataDir, "identity.json", { serverUrl: "https://own.test", deviceKey: "k" });
    const pi = boot();

    await pi.watch();

    expect(pi.asked[0]).toBe("https://own.test");
    await expectRolledBack(pi.commands);
  });

  it("returns from nothing when another install took over while it asked the server", async () => {
    await onTrial();
    const pi = boot("boot-1", {
      reachable: async (minutes) => {
        if (minutes >= 10) await onTrial({ version: NEWER, previous: OLD });
        return true;
      },
    });

    await pi.watch();

    expect(await current()).toBe(NEW);
    expect(pi.commands).toEqual([]);
    expect(await state("failed.json")).toBeNull();
    expect(await state("trial.json")).toMatchObject({ version: NEWER });
  });

  it("leaves off when another install has taken over", async () => {
    await onTrial();
    const pi = boot("boot-1", {
      at: async (minutes) => {
        if (minutes === 5) await onTrial({ version: NEWER, previous: OLD });
      },
    });

    await pi.watch();

    expect(pi.commands).toEqual([]);
    expect(await state("trial.json")).toMatchObject({ version: NEWER });
    expect(existsSync(join(stateDir, "failed.json"))).toBe(false);
  });
});

describe("with no display connected", () => {
  const always = () => true;

  /** Still on trial after hours, and nothing was given up. */
  async function expectHeld(commands: string[][]) {
    expect(await current()).toBe(NEW);
    expect(await state("failed.json")).toBeNull();
    expect(await state("trial.json")).toMatchObject({ version: NEW });
    expect(commands).toEqual([]);
  }

  it("holds the trial for as long as that lasts", async () => {
    await onTrial();
    const pi = boot("boot-1", { tvOff: always, offAfter: 180 });

    await pi.watch();

    await expectHeld(pi.commands);
  });

  it("does not end it as working either", async () => {
    await onTrial();
    await healthy();
    await noDisplayNote();
    const pi = boot("boot-1", { tvOff: always, offAfter: 30 });

    await pi.watch();

    await expectHeld(pi.commands);
  });

  it("ends it as working once a display is there again", async () => {
    await onTrial();
    const pi = boot("boot-1", {
      tvOff: (m) => m < 30,
      at: async (m) => {
        if (m > 33) await healthy();
      },
    });

    await pi.watch();

    await expectKept(pi.commands);
  });

  it("counts the 10 minutes only with a display connected", async () => {
    await onTrial();
    const pi = boot("boot-1", { tvOff: (m) => m < 30 });

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeGreaterThan(39);
    expect(pi.minutes()).toBeLessThan(42);
  });

  it("adds up the time before and after the TV was off", async () => {
    await onTrial();
    const pi = boot("boot-1", { tvOff: (m) => m >= 6 && m < 60 });

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeGreaterThan(62);
    expect(pi.minutes()).toBeLessThan(66);
  });

  it("does not count such a start towards the third", async () => {
    await onTrial();

    for (const bootId of ["boot-1", "boot-2", "boot-3", "boot-4"]) {
      const pi = boot(bootId, { tvOff: always, offAfter: 2 });
      await pi.watch();
      await expectHeld(pi.commands);
    }
    // The watch starting again in the same boot takes nothing off twice.
    await boot("boot-4", { tvOff: always, offAfter: 2 }).watch();
    expect(await state("trial.json")).toMatchObject({ boots: 0 });
  });

  it("waits at what would be the third start for the player to say so", async () => {
    await onTrial({ boots: 2 });
    const pi = boot("boot-3", { tvOff: always, offAfter: 30 });

    await pi.watch();

    await expectHeld(pi.commands);
    expect(await state("trial.json")).toMatchObject({ boots: 2 });
  });

  it("undoes at the third start a version that never checks in, all the same", async () => {
    await onTrial({ boots: 2 });
    const pi = boot("boot-3", { tvOff: always, silent: true, reachable: () => false });

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeLessThan(4);
  });

  it("undoes after 10 minutes a version that never checks in, all the same", async () => {
    await onTrial();
    const pi = boot("boot-1", { tvOff: always, silent: true });

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeLessThan(11);
  });

  it("finishes a return already decided", async () => {
    await onTrial();
    await put(stateDir, "failed.json", { version: NEW });
    await noDisplayNote();
    const pi = boot("boot-1", { tvOff: always });

    await pi.watch();

    await expectRolledBack(pi.commands);
  });

  it("holds no longer once the player stops saying so", async () => {
    await onTrial();
    await noDisplayNote();
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
    // The note is good for 3 minutes.
    expect(pi.minutes()).toBeGreaterThan(12.5);
    expect(pi.minutes()).toBeLessThan(15);
  });

  it.each([
    ["of another version", { version: OLD }],
    ["from another start", { boot: "boot-0" }],
    ["that is old", { uptime: 5 - 4 * 60 }],
    ["from a time yet to come", { uptime: 10_000 }],
  ])("takes no note %s", async (_label, over) => {
    await onTrial();
    await noDisplayNote(over);
    const pi = boot();

    await pi.watch();

    await expectRolledBack(pi.commands);
    expect(pi.minutes()).toBeLessThan(11);
  });
});

describe("reaching the server", () => {
  const answering = (status: number, body: string) =>
    vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

  it("counts only LyneSign's own answer", async () => {
    const fetch = answering(200, '{"status":"ok"}');

    expect(await serverReachable(`${SERVER}/`, fetch)).toBe(true);

    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`${SERVER}/api/health`);
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ redirect: "error" });
  });

  it.each([
    ["a captive portal", 200, "<html>Sign in</html>"],
    ["another service", 200, '{"ok":true}'],
    ["a server with no database", 503, '{"status":"error"}'],
    ["a missing page", 404, '{"status":"ok"}'],
  ])("does not count %s", async (_label, status, body) => {
    expect(await serverReachable(SERVER, answering(status, body))).toBe(false);
  });

  it("does not count a request that does not arrive", async () => {
    const fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await serverReachable(SERVER, fetch)).toBe(false);
  });
});
