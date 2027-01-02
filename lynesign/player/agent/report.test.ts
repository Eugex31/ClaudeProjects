import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createReporter,
  parseEdid,
  readDisplay,
  PLAYER_VERSION,
  readFreeBytes,
  readNetwork,
  readSerial,
  readTemperature,
  readThrottled,
  readTimeZone,
  readTv,
} from "./report";

const SERIAL_FILE = "sys/firmware/devicetree/base/serial-number";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lynesign-report-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

async function put(path: string, data: string | Buffer) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), data);
}

const missing = async () => {
  throw new Error("spawn vcgencmd ENOENT");
};

/** The first block of what a TV says about itself over HDMI. */
function edid({ name = "QBR55" as string | null, timing = true } = {}): Buffer {
  const bytes = Buffer.alloc(128);
  bytes.set([0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0]);
  bytes.set([0x4c, 0x2d], 8); // SAM
  bytes.set([0x34, 0x12], 10); // product 0x1234
  if (timing) {
    // 1920 by 1080, in the first descriptor.
    bytes.set([0x02, 0x3a, 0x80, 0x18, 0x71, 0x38, 0x2d, 0x40], 54);
  }
  if (name !== null) {
    bytes.set([0, 0, 0, 0xfc, 0], 72);
    bytes.write(`${name}\n`.padEnd(13, " "), 77, "latin1");
  }
  return bytes;
}

const address = (address: string, over: object = {}) => ({
  address,
  family: "IPv4" as const,
  internal: false,
  netmask: "255.255.255.0",
  mac: "00:00:00:00:00:00",
  cidr: null,
  ...over,
});

describe("the serial number", () => {
  it("is read from the Pi, without the NUL that ends it", async () => {
    await put(SERIAL_FILE, "10000000abcdef01\0");

    expect(await readSerial(root, {})).toBe("10000000abcdef01");
  });

  it("can be set for a computer that is not a Pi", async () => {
    expect(await readSerial(root, { LYNESIGN_PLAYER_SERIAL: "TEST-1" })).toBe("TEST-1");
  });

  it("is null when there is none the server would take", async () => {
    expect(await readSerial(root, {})).toBeNull();
    expect(await readSerial(root, { LYNESIGN_PLAYER_SERIAL: "not a serial" })).toBeNull();
    await put(SERIAL_FILE, "\0");
    expect(await readSerial(root, {})).toBeNull();
  });
});

describe("the readers", () => {
  it("reads the temperature, or null", async () => {
    expect(await readTemperature(root)).toBeNull();
    await put("sys/class/thermal/thermal_zone0/temp", "48534\n");
    expect(await readTemperature(root)).toBe(48.5);
    await put("sys/class/thermal/thermal_zone0/temp", "hot");
    expect(await readTemperature(root)).toBeNull();
  });

  it("reads the throttle flags, or null", async () => {
    const asked: unknown[] = [];
    const run = async (command: string, args: string[]) => {
      asked.push([command, args]);
      return "throttled=0x50005\n";
    };

    expect(await readThrottled(run)).toBe(0x50005);
    expect(asked).toEqual([["vcgencmd", ["get_throttled"]]]);
    expect(await readThrottled(missing)).toBeNull();
    expect(await readThrottled(async () => "VCHI initialization failed")).toBeNull();
  });

  it("reads the free space, or null", async () => {
    expect(await readFreeBytes(root)).toBeGreaterThan(0);
    expect(await readFreeBytes(join(root, "none"))).toBeNull();
  });

  it("names the network, a cable before Wi-Fi, or null", () => {
    const lo = [address("127.0.0.1", { internal: true })];
    const wlan0 = [address("192.168.1.30")];
    const eth0 = [address("fe80::1", { family: "IPv6" }), address("192.168.1.20")];

    expect(readNetwork(() => ({ lo, wlan0, eth0 }))).toEqual({
      type: "ethernet",
      ip: "192.168.1.20",
    });
    expect(readNetwork(() => ({ lo, wlan0, eth0: [eth0[0]] }))).toEqual({
      type: "wifi",
      ip: "192.168.1.30",
    });
    expect(readNetwork(() => ({ lo }))).toBeNull();
    expect(
      readNetwork(() => {
        throw new Error("no interfaces");
      }),
    ).toBeNull();
  });

  it("reads maker, model and resolution from the EDID", () => {
    expect(parseEdid(edid())).toEqual({ make: "SAM", model: "QBR55", width: 1920, height: 1080 });
    expect(parseEdid(edid({ name: null }))).toMatchObject({ model: "0x1234" });
    expect(parseEdid(edid({ timing: false }))).toMatchObject({ width: 0, height: 0 });
    expect(parseEdid(Buffer.alloc(0))).toBeNull();
    expect(parseEdid(Buffer.alloc(128))).toBeNull();
    expect(parseEdid(edid().subarray(0, 100))).toBeNull();
  });

  it.each([
    ["one port has a display", ["disconnected", "connected"], true],
    ["one has and one cannot be read", ["connected", ""], true],
    ["no port has one", ["disconnected", "disconnected"], false],
    ["a port does not know", ["disconnected", "unknown"], null],
    ["a port cannot be read", ["disconnected", ""], null],
    ["there is no port", [], null],
  ])("tells whether a display is connected when %s", async (_label, states, expected) => {
    // Not an HDMI port, so it says nothing about the TV.
    await put("sys/class/drm/card1-Writeback-1/status", "unknown\n");
    for (const [i, state] of states.entries()) {
      await put(`sys/class/drm/card1-HDMI-A-${i + 1}/status`, state && `${state}\n`);
    }

    expect(await readDisplay(root)).toBe(expected);
  });

  it("reads the TV on the HDMI port that has one, or null", async () => {
    expect(await readTv(root)).toBeNull();
    // A port with nothing plugged in has an empty file.
    await put("sys/class/drm/card1-HDMI-A-1/edid", "");
    expect(await readTv(root)).toBeNull();
    await put("sys/class/drm/card1-HDMI-A-2/edid", edid());
    expect(await readTv(root)).toEqual({ make: "SAM", model: "QBR55", width: 1920, height: 1080 });
  });

  it("reads the time zone the Pi is set to, or null", async () => {
    expect(await readTimeZone(root)).toBeNull();
    await put("etc/timezone", "Europe/London\n");
    expect(await readTimeZone(root)).toBe("Europe/London");

    // What localtime links to says more, and newer systems have only that.
    const zone = join(root, "usr/share/zoneinfo/America/New_York");
    await mkdir(zone, { recursive: true });
    await symlink(zone, join(root, "etc/localtime"), "junction");
    expect(await readTimeZone(root)).toBe("America/New_York");
  });
});

describe("the report", () => {
  const reporter = (run = missing as (c: string, a: string[]) => Promise<string>) =>
    createReporter({
      root,
      dataDir: root,
      serial: "10000000abcdef01",
      version: "20261230.1200",
      run,
      interfaces: () => ({ eth0: [address("192.168.1.20")] }),
    });

  it("says what the Pi is and how it is", async () => {
    await put("sys/firmware/devicetree/base/model", "Raspberry Pi 5 Model B Rev 1.0\0");
    await put("etc/os-release", 'PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nID=debian\n');
    await put("sys/class/thermal/thermal_zone0/temp", "48500");
    await put("sys/class/drm/card1-HDMI-A-1/edid", edid());

    const report = await reporter(async () => "throttled=0x0")();

    expect(report).toEqual({
      serial: "10000000abcdef01",
      model: "Raspberry Pi 5 Model B Rev 1.0",
      osVersion: "Debian GNU/Linux 12 (bookworm)",
      playerVersion: "20261230.1200",
      uptimeSeconds: expect.any(Number),
      temperatureC: 48.5,
      throttled: 0,
      freeBytes: expect.any(Number),
      memoryBytes: os.totalmem(),
      network: { type: "ethernet", ip: "192.168.1.20" },
      tv: { make: "SAM", model: "QBR55", width: 1920, height: 1080 },
    });
  });

  it("is still made when nothing can be read", async () => {
    const report = await reporter()();

    expect(report).toMatchObject({
      model: "unknown",
      osVersion: expect.stringMatching(/\S/),
      temperatureC: null,
      throttled: null,
      tv: null,
    });
  });

  it("is made without a reading that does not come", async () => {
    await put("sys/class/thermal/thermal_zone0/temp", "48500");

    const report = await createReporter({
      root,
      dataDir: root,
      serial: "10000000abcdef01",
      // A vcgencmd stuck in the firmware cannot even be killed.
      run: () => new Promise<string>(() => {}),
      patienceMs: 500,
    })();

    expect(report).toMatchObject({ temperatureC: 48.5, throttled: null });
  });

  it("calls an unbuilt player dev", () => {
    expect(PLAYER_VERSION).toBe("dev");
  });
});
