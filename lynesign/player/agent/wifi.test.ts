/** The Wi-Fi as the agent sees it, with a fake nmcli and the real root helper. */

import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import type { NetworkInterfaceInfo } from "node:os";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runRequests } from "../helper/actions";
import { flushHandle } from "../helper/trial";
import { readBootId } from "./report";
import { createWifi } from "./wifi";

const PASSWORD = "correct horse battery";
const WRONG = { error: "That password did not work." };

let dir: string;
let dataDir: string;
let helperDir: string;
let logged: unknown[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-wifi-"));
  dataDir = join(dir, "data");
  helperDir = join(dir, "helper");
  await mkdir(dataDir, { recursive: true });
  logged = [];
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(...args));
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Every file under a folder, so that nothing with the password can hide. */
async function files(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

type Options = {
  /** What nmcli prints for the list. */
  list?: string;
  /** What the helper's nmcli does, or null when no helper runs. */
  join?: (() => Promise<void>) | null;
};

/** The agent's side, with the real helper acting on the requests while it waits. */
function setup({ list = "", join: joining = async () => {} }: Options = {}) {
  const asked: string[][] = [];
  const joined: string[][] = [];
  const clock = { now: 0 };
  const wifi = createWifi({
    dataDir,
    helperDir,
    run: async (command, args) => {
      asked.push([command, ...args]);
      return list;
    },
    uptime: () => clock.now,
    sleep: async (ms) => {
      clock.now += ms;
      if (joining === null) return;
      await runRequests({
        appDir: join(dir, "app"),
        dataDir,
        stateDir: helperDir,
        zoneinfoDir: join(dir, "zoneinfo"),
        bootId: await readBootId("/"),
        uptime,
        flush: flushHandle,
        run: async (command, args) => {
          if (args.includes("show")) return { stdout: "" };
          // Taken from the card before the network is joined.
          expect(await files(dataDir)).toEqual([]);
          joined.push([command, ...args]);
          await joining();
        },
      });
    },
  });
  return { wifi, asked, joined, clock };
}

describe("the list of networks", () => {
  it("is strongest first, with each name once and unnamed ones left out", async () => {
    const list = ["40:Cafe", "90:", "55:Office\\: 2nd \\\\ floor", "70:Shop", "80:Cafe", ""].join(
      "\n",
    );
    const { wifi, asked } = setup({ list });

    expect(await wifi.networks()).toEqual([
      { ssid: "Cafe", signal: 80 },
      { ssid: "Shop", signal: 70 },
      { ssid: "Office: 2nd \\ floor", signal: 55 },
    ]);
    expect(asked).toEqual([["nmcli", "-t", "-f", "SIGNAL,SSID", "device", "wifi", "list"]]);
  });
});

describe("joining a network", () => {
  it("has the helper join it, and answers once it has", async () => {
    const { wifi, joined } = setup();

    expect(await wifi.connect("Shop", PASSWORD)).toEqual({ ok: true });

    expect(joined).toEqual([["nmcli", "device", "wifi", "connect", "Shop", "password", PASSWORD]]);
    expect(await files(dataDir)).toEqual([]);
    expect(logged).toEqual([]);
  });

  it("gives an open network no password", async () => {
    const { wifi, joined } = setup();

    expect(await wifi.connect("Shop", "")).toEqual({ ok: true });

    expect(joined).toEqual([["nmcli", "device", "wifi", "connect", "Shop"]]);
  });

  it("says that the password did not work, and logs no password", async () => {
    const failure = async () => {
      throw Object.assign(new Error(`nmcli device wifi connect Shop password ${PASSWORD}`), {
        code: 4,
      });
    };
    const { wifi } = setup({ join: failure });

    expect(await wifi.connect("Shop", PASSWORD)).toEqual(WRONG);

    expect(logged.map(String).join()).not.toContain(PASSWORD);
    expect(await files(dataDir)).toEqual([]);
  });

  it("does not take the answer to another request for its own", async () => {
    await mkdir(helperDir, { recursive: true });
    await writeFile(join(helperDir, "result.json"), JSON.stringify({ id: "other", ok: true }));
    const { wifi } = setup({ join: null });

    expect(await wifi.connect("Shop", PASSWORD)).toEqual({
      error: "The player did not answer. Try again.",
    });
  });

  it("gives up on a helper that does not answer, and takes the password back", async () => {
    const { wifi, clock } = setup({ join: null });

    await wifi.connect("Shop", PASSWORD);

    // Longer than the helper lets nmcli try.
    expect(clock.now).toBeGreaterThan(2 * 60_000);
    expect(await files(dataDir)).toEqual([]);
  });

  it("refuses a name or password that cannot be right, and asks for nothing", async () => {
    const { wifi, clock } = setup();

    for (const [ssid, password] of [
      ["", PASSWORD],
      ["x".repeat(33), PASSWORD],
      // 17 letters of 2 bytes each.
      ["é".repeat(17), PASSWORD],
      ["-ask", PASSWORD],
      ["Shop\n", PASSWORD],
      ["Shop", "seven77"],
      ["Shop", "p".repeat(64)],
      ["Shop", "password\n"],
    ]) {
      expect({ ssid, password, answer: await wifi.connect(ssid, password) }).toEqual({
        ssid,
        password,
        answer: { error: expect.stringMatching(/\.$/) },
      });
    }
    expect(clock.now).toBe(0);
    expect(await files(dataDir)).toEqual([]);
  });

  it("takes a name of 32 bytes and passwords of 8 and 63 characters", async () => {
    const { wifi } = setup();

    expect(await wifi.connect("é".repeat(16), "p".repeat(8))).toEqual({ ok: true });
    expect(await wifi.connect("x".repeat(32), "p".repeat(63))).toEqual({ ok: true });
  });
});

describe("whether the Pi has a network", () => {
  const address = (value: string, internal = false) =>
    ({ address: value, internal }) as NetworkInterfaceInfo;
  const connected = (interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>) =>
    createWifi({ dataDir, helperDir, interfaces: () => interfaces }).connected();

  it("has one with a cable in or on Wi-Fi", () => {
    expect(connected({ eth0: [address("192.168.1.20")] })).toBe(true);
    expect(connected({ wlan0: [address("10.0.0.7")] })).toBe(true);
  });

  it("has none with only addresses that lead nowhere", () => {
    expect(connected({})).toBe(false);
    expect(
      connected({
        lo: [address("127.0.0.1", true)],
        eth0: [address("169.254.10.1"), address("fe80::1")],
      }),
    ).toBe(false);
  });
});
