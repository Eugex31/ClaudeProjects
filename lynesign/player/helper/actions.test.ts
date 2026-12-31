/** What the root helper does for the player, against a card in a temporary folder. */

import { generateKeyPairSync } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { packRelease } from "../../src/lib/releases/format";
import type { HelperRequest } from "../shared/protocol";
import { runRequest, runRequests, type HelperDeps } from "./actions";
import { currentVersion, flushHandle, switchTo } from "./trial";

const OLD = "20261201.0900";
const OLDER = "20261101.0900";
const NEW = "20261230.1200";
const NEWER = "20270102.0900";
const SERVER = "https://signs.test";
const BOOT = "boot-1";

const keys = () =>
  generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
const { publicKey, privateKey } = keys();

const releaseFiles = (version: string) => [
  { path: "agent.mjs", mode: 0o644, data: Buffer.from(`agent ${version}`) },
  { path: "kiosk.sh", mode: 0o755, data: Buffer.from(`#!/bin/sh\n# ${version}\n`) },
  { path: "splash.png", mode: 0o644, data: Buffer.from(`splash ${version}`) },
  { path: "page/index.html", mode: 0o644, data: Buffer.from(`page ${version}`) },
  { path: "page/assets/a.js", mode: 0o644, data: Buffer.from(`script ${version}`) },
];

let dir: string;
let appDir: string;
let dataDir: string;
let stateDir: string;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-helper-"));
  appDir = join(dir, "app");
  dataDir = join(dir, "data");
  stateDir = join(dir, "state");
  for (const folder of [appDir, join(dataDir, "incoming"), join(dataDir, "requests")]) {
    await mkdir(folder, { recursive: true });
  }
  await mkdir(join(dir, "zoneinfo", "America"), { recursive: true });
  await writeFile(join(dir, "zoneinfo", "America", "New_York"), "tz");
  await writeFile(join(appDir, "release-key.pub"), publicKey);
  await installed(OLD);
  await writeFile(join(dataDir, "identity.json"), JSON.stringify({ serverUrl: SERVER }));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A release already on the card, and current. */
async function installed(version: string) {
  const folder = join(appDir, "releases", version);
  await mkdir(join(folder, "page"), { recursive: true });
  for (const { path, data } of releaseFiles(version)) {
    if (path.split("/").length < 3) await writeFile(join(folder, path), data);
  }
  await switchTo(appDir, version, flushHandle);
}

async function download(version: string, bytes?: Buffer) {
  const file = `${version}.lsrelease`;
  await writeFile(
    join(dataDir, "incoming", file),
    bytes ?? packRelease(version, releaseFiles(version), privateKey),
  );
  return file;
}

function setup(over: Partial<HelperDeps> = {}) {
  /** Every command, with the version that was current when it ran. */
  const commands: { argv: string[]; current: string | null }[] = [];
  const deps: HelperDeps = {
    appDir,
    dataDir,
    stateDir,
    zoneinfoDir: join(dir, "zoneinfo"),
    bootId: BOOT,
    uptime: () => 1000,
    run: vi.fn(async (command: string, args: string[]) => {
      commands.push({ argv: [command, ...args], current: await currentVersion(appDir) });
    }),
    flush: flushHandle,
    ...over,
  };
  return { deps, commands, ran: () => commands.map(({ argv }) => argv) };
}

const install = (file: string, id = "1") => ({ id, action: "install", file });
/** Lists the saved connections, to tell what an attempt to join added. */
const PROFILES = ["nmcli", "-t", "-f", "UUID,TYPE", "connection", "show"];
const REBOOT = ["systemctl", "reboot"];

const json = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8").catch(() => "null"));
const state = (name: string) => json(join(stateDir, name));
const releases = async () => (await readdir(join(appDir, "releases"))).sort();
const incoming = () => readdir(join(dataDir, "incoming"));
const agentOf = (version: string) =>
  readFile(join(appDir, "releases", version, "agent.mjs"), "utf8");
const current = () => currentVersion(appDir);

/** The current version has everything a release has. */
async function expectWhole(version: string) {
  for (const { path, data } of releaseFiles(version)) {
    if (path === "page/assets/a.js" && version === OLD) continue;
    expect(await readFile(join(appDir, "current", path))).toEqual(data);
  }
}

describe("installing a release", () => {
  it("writes it whole beside the old one, then moves current to it and restarts", async () => {
    await writeFile(join(dataDir, "healthy.json"), JSON.stringify({ version: NEW }));
    const flushed: { path: string; current: string | null }[] = [];
    const { deps, commands } = setup({
      flush: async (handle, path) => {
        flushed.push({ path, current: await current() });
        await flushHandle(handle, path);
      },
    });

    await runRequest(install(await download(NEW)), deps);

    expect(await current()).toBe(NEW);
    await expectWhole(NEW);
    expect(await releases()).toEqual([OLD, NEW]);
    expect(await agentOf(OLD)).toBe(`agent ${OLD}`);
    expect(commands).toEqual([{ argv: REBOOT, current: NEW }]);
    // Every file, and the folders holding them, were on the card before the switch.
    const before = flushed.filter((f) => f.current === OLD).map((f) => f.path);
    for (const { path } of releaseFiles(NEW)) {
      expect(before.some((p) => p.endsWith(join(`${NEW}.new`, path)))).toBe(true);
    }
    expect(before).toContain(join(appDir, "releases", `${NEW}.new`, "page", "assets"));
    expect(before).toContain(join(appDir, "releases"));
    expect(flushed.some((f) => f.current === NEW && f.path === appDir)).toBe(true);
    // As was the removal of an earlier "it works", which would end the trial at once.
    expect(before).toContain(dataDir);

    expect(await state("trial.json")).toEqual({
      version: NEW,
      previous: OLD,
      boots: 0,
      bootId: BOOT,
      serverUrl: SERVER,
    });
    expect(await state("result.json")).toEqual({ id: "1", ok: true });
    expect(await state("failed.json")).toBeNull();
    expect(await incoming()).toEqual([]);
    expect(existsSync(join(dataDir, "healthy.json"))).toBe(false);
  });

  it("takes an older release than the current one", async () => {
    const { deps } = setup();

    await runRequest(install(await download(OLDER)), deps);

    expect(await current()).toBe(OLDER);
    expect(await state("trial.json")).toMatchObject({ version: OLDER, previous: OLD });
  });

  it.each([
    ["signed by another key", () => packRelease(NEW, releaseFiles(NEW), keys().privateKey)],
    ["not a release", () => Buffer.from("<html></html>")],
    ["another version than asked for", () => packRelease(NEWER, releaseFiles(NEWER), privateKey)],
  ])("installs nothing of a file %s, and records the failure", async (_label, bytes) => {
    const { deps, ran } = setup();

    await runRequest(install(await download(NEW, bytes())), deps);

    expect(await releases()).toEqual([OLD]);
    expect(await current()).toBe(OLD);
    expect(ran()).toEqual([]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
    expect(await state("failed.json")).toEqual({ version: NEW });
    expect(await state("trial.json")).toBeNull();
    expect(await incoming()).toEqual([]);
  });

  it("does not call a release failed when its file is not there", async () => {
    const { deps, ran } = setup();

    await runRequest(install(`${NEW}.lsrelease`), deps);

    expect(await state("result.json")).toEqual({ id: "1", ok: false });
    expect(await state("failed.json")).toBeNull();
    expect(ran()).toEqual([]);
  });

  it("does not call a release failed when the card cannot take it", async () => {
    const { deps, ran } = setup({
      flush: async () => {
        throw new Error("ENOSPC");
      },
    });

    await runRequest(install(await download(NEW)), deps);

    expect(await current()).toBe(OLD);
    await expectWhole(OLD);
    expect(await state("failed.json")).toBeNull();
    expect(ran()).toEqual([]);
  });

  it("leaves the running folder alone when the version is already current", async () => {
    await writeFile(join(appDir, "releases", OLD, "mark"), "kept");
    const { deps, ran } = setup();

    await runRequest(install(await download(OLD)), deps);

    expect(await readFile(join(appDir, "releases", OLD, "mark"), "utf8")).toBe("kept");
    expect(ran()).toEqual([]);
    expect(await state("result.json")).toEqual({ id: "1", ok: true });
    expect(await state("trial.json")).toBeNull();
    expect(await incoming()).toEqual([]);
  });

  it.each([
    "../20261230.1200.lsrelease",
    "/etc/20261230.1200.lsrelease",
    "20261230.1200.lsrelease/../x",
    "x/20261230.1200.lsrelease",
    "20261230.1200",
    "",
    5,
  ])("takes no file name %j", async (file) => {
    await writeFile(join(dataDir, "20261230.1200.lsrelease"), "outside incoming");
    const { deps, ran } = setup();

    await runRequest({ id: "1", action: "install", file }, deps);

    expect(await state("result.json")).toEqual({ id: "1", ok: false });
    expect(await state("failed.json")).toBeNull();
    expect(existsSync(join(dataDir, "20261230.1200.lsrelease"))).toBe(true);
    expect(await releases()).toEqual([OLD]);
    expect(ran()).toEqual([]);
  });

  it("follows no link out of the incoming folder", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(
      join(outside, `${NEW}.lsrelease`),
      packRelease(NEW, releaseFiles(NEW), privateKey),
    );
    await rm(join(dataDir, "incoming"), { recursive: true });
    await symlink(outside, join(dataDir, "incoming"), "junction");
    const { deps, ran } = setup();

    await runRequest(install(`${NEW}.lsrelease`), deps);

    expect(await readdir(outside)).toEqual([`${NEW}.lsrelease`]);
    expect(await releases()).toEqual([OLD]);
    expect(ran()).toEqual([]);
  });

  it("keeps only the current release and the one before", async () => {
    await installed(OLDER);
    await installed(OLD);
    await mkdir(join(appDir, "releases", `${NEWER}.new`));
    const { deps } = setup();

    await runRequest(install(await download(NEW)), deps);

    expect(await releases()).toEqual([OLD, NEW]);
  });

  it("deletes no version when the link to the current one cannot be read", async () => {
    await rm(join(appDir, "current"), { recursive: true, force: true });
    const { deps } = setup();

    await runRequest(install(await download(NEW)), deps);

    expect(await releases()).toEqual([OLD, NEW]);
    expect(await current()).toBe(NEW);
  });

  it("keeps the last proven version to return to while another is on trial", async () => {
    const { deps } = setup();
    await runRequest(install(await download(NEW)), deps);

    await runRequest(install(await download(NEWER), "2"), deps);

    expect(await current()).toBe(NEWER);
    expect(await state("trial.json")).toMatchObject({ version: NEWER, previous: OLD });
    expect(await releases()).toEqual([OLD, NEWER]);
  });

  it("returns to a version from a trial once it has checked in", async () => {
    const { deps } = setup();
    await runRequest(install(await download(NEW)), deps);
    await writeFile(join(dataDir, "healthy.json"), JSON.stringify({ version: NEW }));

    await runRequest(install(await download(NEWER), "2"), deps);

    expect(await state("trial.json")).toMatchObject({ version: NEWER, previous: NEW });
  });

  it("goes back to the proven version during a trial without writing it again", async () => {
    const { deps, ran } = setup();
    await runRequest(install(await download(NEW)), deps);
    await writeFile(join(appDir, "releases", OLD, "mark"), "kept");

    await runRequest(install(await download(OLD), "2"), deps);

    expect(await current()).toBe(OLD);
    expect(await readFile(join(appDir, "releases", OLD, "mark"), "utf8")).toBe("kept");
    expect(await state("trial.json")).toBeNull();
    expect(ran()).toEqual([REBOOT, REBOOT]);
  });

  it("forgets that a version failed when it is installed again", async () => {
    await mkdir(stateDir);
    await writeFile(join(stateDir, "failed.json"), JSON.stringify({ version: NEW }));
    const { deps } = setup();

    await runRequest(install(await download(NEW)), deps);

    expect(await state("failed.json")).toBeNull();
  });

  it("leaves current on a whole version wherever the power is cut", async () => {
    // One run to count the steps, then one cut after each of them.
    let steps = 0;
    const count = setup({
      flush: async (handle, path) => {
        steps++;
        await flushHandle(handle, path);
      },
    });
    await runRequest(install(await download(NEW)), count.deps);
    expect(steps).toBeGreaterThan(8);

    for (let cut = 1; cut <= steps; cut++) {
      await rm(appDir, { recursive: true, force: true, maxRetries: 5 });
      await rm(stateDir, { recursive: true, force: true, maxRetries: 5 });
      await mkdir(appDir);
      await writeFile(join(appDir, "release-key.pub"), publicKey);
      await installed(OLD);
      let step = 0;
      let dead = false;
      const { deps } = setup({
        flush: async (handle, path) => {
          await flushHandle(handle, path);
          // Nothing more reaches the card after the cut.
          if (++step >= cut) dead = true;
          if (dead) throw new Error("power cut");
        },
        run: async () => {},
      });

      await runRequest(install(await download(NEW)), deps);

      const now = await current();
      expect([cut, [OLD, NEW].includes(now!)]).toEqual([cut, true]);
      await expectWhole(now!);
      // A new version is never running without the way back being on the card.
      if (now === NEW) {
        expect(await state("trial.json")).toMatchObject({ version: NEW, previous: OLD });
      }
    }
  });
});

describe("the other actions", () => {
  it.each([{ action: "format" }, { action: "" }, {}])("refuses %j", async (request) => {
    const { deps, ran } = setup();

    await runRequest({ id: "1", ...request }, deps);

    expect(ran()).toEqual([]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
  });

  it("sets a time zone the system knows", async () => {
    const { deps, ran } = setup();

    await runRequest({ id: "1", action: "timezone", zone: "America/New_York" }, deps);

    expect(ran()).toEqual([["timedatectl", "set-timezone", "America/New_York"]]);
    expect(await state("result.json")).toEqual({ id: "1", ok: true });
  });

  it.each([
    "Mars/Olympus",
    "America",
    "../zoneinfo/America/New_York",
    "America/../America/New_York",
    "-h",
    "/America/New_York",
    "",
    7,
  ])("refuses the time zone %j", async (zone) => {
    const { deps, ran } = setup();

    await runRequest({ id: "1", action: "timezone", zone }, deps);

    expect(ran()).toEqual([]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
  });

  it("joins a network with the name and password as they are", async () => {
    const { deps, ran } = setup();
    const password = 'My "Home" $1';

    await runRequest({ id: "1", action: "wifi", ssid: "Café; reboot", password }, deps);
    await runRequest({ id: "2", action: "wifi", ssid: "open one", password: "" }, deps);

    expect(ran()).toEqual([
      PROFILES,
      ["nmcli", "device", "wifi", "connect", "Café; reboot", "password", password],
      PROFILES,
      ["nmcli", "device", "wifi", "connect", "open one"],
    ]);
    expect(await state("result.json")).toEqual({ id: "2", ok: true });
  });

  /**
   * An nmcli whose attempt to connect fails. `saved` is what it lists before
   * the attempt and after it, as `uuid:type` lines, or an error.
   */
  function failing(saved: (string[] | Error)[], deletes: "work" | "fail" = "work") {
    const ran: string[][] = [];
    const { deps } = setup({
      run: async (command, args) => {
        ran.push([command, ...args]);
        if (args.includes("connect")) throw new Error(`Command failed: ${args.join(" ")}`);
        if (args.includes("delete")) {
          if (deletes === "fail") throw new Error("Not authorized.");
          return { stdout: "" };
        }
        const listed = saved.shift()!;
        if (listed instanceof Error) throw listed;
        return { stdout: listed.map((line) => `${line}\n`).join("") };
      },
    });
    const join = () =>
      runRequest({ id: "1", action: "wifi", ssid: "home", password: "secret-word" }, deps);
    return { ran, join };
  }
  const CONNECT = ["nmcli", "device", "wifi", "connect", "home", "password", "secret-word"];
  const remove = (uuid: string) => ["nmcli", "connection", "delete", "uuid", uuid];
  const OLD_WIFI = "aaaa:802-11-wireless";
  const NEW_WIFI = "bbbb:802-11-wireless";

  it("removes the profile a failed attempt saved, and no other", async () => {
    const before = [OLD_WIFI, "cccc:802-3-ethernet"];
    // A cable plugged in meanwhile gets a profile of its own, which stays.
    const { ran, join } = failing([before, [NEW_WIFI, ...before, "dddd:802-3-ethernet"]]);

    await join();

    expect(ran).toEqual([PROFILES, CONNECT, PROFILES, remove("bbbb")]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
  });

  it("removes nothing when a failed attempt saved nothing", async () => {
    const { ran, join } = failing([[OLD_WIFI], [OLD_WIFI]]);

    await join();

    expect(ran).toEqual([PROFILES, CONNECT, PROFILES]);
  });

  it.each([
    ["before", [new Error("no"), [OLD_WIFI]], [PROFILES, CONNECT]],
    ["after", [[OLD_WIFI], new Error("no")], [PROFILES, CONNECT, PROFILES]],
  ])("removes nothing when the profiles cannot be listed %s", async (_when, saved, commands) => {
    const { ran, join } = failing(saved);

    await join();

    expect(ran).toEqual(commands);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
  });

  it("answers the same when the profile cannot be removed", async () => {
    const { ran, join } = failing([[], [NEW_WIFI]], "fail");

    await join();

    expect(ran).toEqual([PROFILES, CONNECT, PROFILES, remove("bbbb")]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
    expect(logged.mock.calls.map(String).join()).not.toContain("secret-word");
  });

  it.each([
    ["no name", "", "password1"],
    ["a name over 32 bytes", "é".repeat(17), "password1"],
    ["a name that reads as an option", "--ask", "password1"],
    ["a name with a new line", "a\nb", "password1"],
    ["a short password", "home", "1234567"],
    ["a long password", "home", "x".repeat(65)],
    ["a password that reads as an option", "home", "--show-secrets"],
    ["a password with a NUL", "home", "password\0"],
    ["a password that is not text", "home", 12345678],
  ])("refuses %s", async (_label, ssid, password) => {
    const { deps, ran } = setup();

    await runRequest({ id: "1", action: "wifi", ssid, password }, deps);

    expect(ran()).toEqual([]);
    expect(await state("result.json")).toEqual({ id: "1", ok: false });
  });

  it("says that a network was not joined, and keeps the password out of the log", async () => {
    const { deps } = setup({
      run: async (command, args) => {
        throw new Error(`Command failed: ${command} ${args.join(" ")}`);
      },
    });

    await runRequest({ id: "1", action: "wifi", ssid: "home", password: "secret-word" }, deps);

    expect(await state("result.json")).toEqual({ id: "1", ok: false });
    expect(logged).toHaveBeenCalled();
    expect(logged.mock.calls.map(String).join()).not.toContain("secret-word");
  });

  it("restarts the Pi, having said so", async () => {
    let said: unknown;
    const { deps } = setup({
      run: async () => {
        said = await state("result.json");
      },
    });

    await runRequest({ id: "1", action: "reboot" }, deps);

    expect(said).toEqual({ id: "1", ok: true });
  });
});

describe("the requests folder", () => {
  const made = (over: Partial<{ boot: string; uptime: number }> = {}) => ({
    boot: BOOT,
    uptime: 990,
    ...over,
  });
  const leave = (name: string, request: unknown) =>
    writeFile(join(dataDir, "requests", name), JSON.stringify(request));
  const waiting = async () => (await readdir(join(dataDir, "requests"))).sort();
  const zone = (id: string, uptime: number): HelperRequest => ({
    id,
    action: "timezone",
    zone: "America/New_York",
    made: made({ uptime }),
  });

  it("removes each request before acting on it, oldest first", async () => {
    await leave("b.json", { id: "b", action: "wifi", ssid: "two", password: "", made: made() });
    await leave("c.json", zone("c", 995));
    await leave("a.json", { id: "a", action: "wifi", ssid: "one", password: "", made: made() });
    const seen: [string, string[]][] = [];
    const { deps } = setup({
      run: async (_command, args) => {
        if (args.includes("show")) return { stdout: "" };
        seen.push([args.at(-1)!, await waiting()]);
      },
    });

    await runRequests(deps);

    expect(seen).toEqual([
      ["one", ["b.json", "c.json"]],
      ["two", ["c.json"]],
      ["America/New_York", []],
    ]);
  });

  it.each([
    ["from before this start", made({ boot: "boot-0" })],
    ["with no time it was made", undefined],
    ["older than 15 minutes", made({ uptime: 1000 - 15 * 60 - 1 })],
    ["from a time yet to come", made({ uptime: 2000 })],
  ])("drops a request %s without acting on it", async (_label, when) => {
    await leave("a.json", { id: "a", action: "reboot", made: when });
    const { deps, ran } = setup();

    await runRequests(deps);

    expect(ran()).toEqual([]);
    expect(await waiting()).toEqual([]);
  });

  it("restarts once however many times it is asked", async () => {
    await leave("a.json", { id: "a", action: "reboot", made: made() });
    await leave("b.json", { id: "b", action: "reboot", made: made() });
    const { deps, ran } = setup();

    await runRequests(deps);

    expect(ran()).toEqual([REBOOT]);
  });

  it("clears away what is not a request, and leaves one still being written", async () => {
    await writeFile(join(dataDir, "requests", "a.json"), "{not json");
    await leave("b.json", [1]);
    await writeFile(join(dataDir, "requests", "c.json"), "x".repeat(70_000));
    await mkdir(join(dataDir, "requests", "d.json"));
    await mkdir(join(dir, "elsewhere"));
    await writeFile(join(dir, "elsewhere", "keep"), "kept");
    await symlink(join(dir, "elsewhere"), join(dataDir, "requests", "e.json"), "junction");
    await writeFile(join(dataDir, "requests", "f.json.tmp"), "half");
    const { deps, ran } = setup();

    await runRequests(deps);

    expect(ran()).toEqual([]);
    expect((await waiting()).filter((name) => name.endsWith(".json"))).toEqual([]);
    expect(await waiting()).toContain("f.json.tmp");
    expect(await readdir(join(dir, "elsewhere"))).toEqual(["keep"]);
  });

  it("follows no link in place of the folder", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(
      join(outside, "a.json"),
      JSON.stringify({ id: "a", action: "reboot", made: made() }),
    );
    await rm(join(dataDir, "requests"), { recursive: true });
    await symlink(outside, join(dataDir, "requests"), "junction");
    const { deps, ran } = setup();

    await runRequests(deps);

    expect(ran()).toEqual([]);
    expect(await readdir(outside)).toEqual(["a.json"]);
    expect(existsSync(join(dataDir, "requests"))).toBe(false);
  });

  it("does nothing when there is no folder", async () => {
    await rm(join(dataDir, "requests"), { recursive: true });
    const { deps, ran } = setup();

    await runRequests(deps);

    expect(ran()).toEqual([]);
  });
});
