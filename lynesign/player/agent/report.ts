// What the Pi says about itself at each check-in. Every reader answers null when
// its source is missing or does not answer, so that one that cannot be read never
// stops the report.
//
// `root` is "/" on the Pi. Tests give a folder of their own.

import { execFile } from "node:child_process";
import { readdir, readFile, readlink, statfs } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { DeviceReport } from "../../src/lib/devices/types";

/** Set by build.mjs. */
declare const __PLAYER_VERSION__: string;
export const PLAYER_VERSION =
  typeof __PLAYER_VERSION__ === "string" ? __PLAYER_VERSION__ : "dev";

const COMMAND_TIMEOUT_MS = 5000;
/** Longer than a command is given: a process stuck in the firmware outlives its timeout. */
const PATIENCE_MS = 10_000;
/** The form of serial number the server accepts. */
const SERIAL = /^[A-Za-z0-9-]{1,64}$/;
const EDID_HEADER = Buffer.from([0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0]);
/** Where the four descriptors of an EDID block start. */
const DESCRIPTORS = [54, 72, 90, 108];
const NAME_DESCRIPTOR = 0xfc;

/** Runs a program without a shell and answers what it printed. */
export type Run = (command: string, args: string[]) => Promise<string>;

const runProgram: Run = async (command, args) =>
  (await promisify(execFile)(command, args, { timeout: COMMAND_TIMEOUT_MS })).stdout;

/** The reading, or null when it has not come in time. */
function inTime<T>(reading: Promise<T>, patienceMs: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, patienceMs, null)));
  return Promise.race([reading, late]).finally(() => clearTimeout(timer));
}

async function readText(root: string, path: string): Promise<string | null> {
  try {
    // Files of the device tree end with a NUL.
    return (await readFile(join(root, path), "utf8")).replaceAll("\0", "").trim() || null;
  } catch {
    return null;
  }
}

/** Which start of the system this is, or empty where that is not told. */
export async function readBootId(root: string): Promise<string> {
  return (await readText(root, "proc/sys/kernel/random/boot_id")) ?? "";
}

export async function readSerial(
  root: string,
  env: Record<string, string | undefined>,
): Promise<string | null> {
  const serial =
    env.LYNESIGN_PLAYER_SERIAL ||
    (await readText(root, "sys/firmware/devicetree/base/serial-number"));
  return serial !== null && SERIAL.test(serial) ? serial : null;
}

export async function readTemperature(root: string): Promise<number | null> {
  const thousandths = Number((await readText(root, "sys/class/thermal/thermal_zone0/temp")) ?? NaN);
  return Number.isFinite(thousandths) ? Math.round(thousandths / 100) / 10 : null;
}

export async function readThrottled(run: Run): Promise<number | null> {
  try {
    const flags = /throttled=0x([0-9a-f]+)/i.exec(await run("vcgencmd", ["get_throttled"]));
    return flags ? parseInt(flags[1], 16) : null;
  } catch {
    return null;
  }
}

export async function readFreeBytes(dir: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await statfs(dir);
    return bavail * bsize;
  } catch {
    return null;
  }
}

/** The IPv4 address of the cable, or else of the Wi-Fi. */
export function readNetwork(
  interfaces: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>,
): DeviceReport["network"] | null {
  let found: [string, os.NetworkInterfaceInfo[] | undefined][];
  try {
    found = Object.entries(interfaces());
  } catch {
    return null;
  }
  for (const [type, name] of [
    ["ethernet", /^(eth|en)/],
    ["wifi", /^wl/],
  ] as const) {
    for (const [device, addresses] of found) {
      const ip = name.test(device) && addresses?.find((a) => a.family === "IPv4" && !a.internal);
      if (ip) return { type, ip: ip.address };
    }
  }
  return null;
}

/** The maker, name and preferred resolution in the first block of an EDID. */
export function parseEdid(edid: Buffer): DeviceReport["tv"] {
  if (edid.length < 128 || !edid.subarray(0, 8).equals(EDID_HEADER)) return null;
  // Three letters of 5 bits each, where 1 is A.
  const maker = edid.readUInt16BE(8);
  const make = [10, 5, 0]
    .map((shift) => String.fromCharCode(64 + ((maker >> shift) & 31)))
    .join("");
  let model = `0x${edid.readUInt16LE(10).toString(16).padStart(4, "0")}`;
  let width = 0;
  let height = 0;
  for (const at of DESCRIPTORS) {
    const part = edid.subarray(at, at + 18);
    // A pixel clock of zero marks a descriptor that holds text, not a timing.
    if (part.readUInt16LE(0) !== 0) {
      // The first timing is the one the TV prefers.
      width ||= part[2] | ((part[4] & 0xf0) << 4);
      height ||= part[5] | ((part[7] & 0xf0) << 4);
    } else if (part[3] === NAME_DESCRIPTOR) {
      model = part.toString("latin1", 5).split("\n")[0].trim() || model;
    }
  }
  return { make, model, width, height };
}

/** What the TV on an HDMI port says about itself. */
export async function readTv(root: string): Promise<DeviceReport["tv"]> {
  const ports = join(root, "sys/class/drm");
  const names = await readdir(ports).catch(() => []);
  for (const name of names.filter((n) => n.includes("HDMI")).sort()) {
    // Empty for a port with nothing plugged in.
    const edid = await readFile(join(ports, name, "edid")).catch(() => null);
    const tv = edid && parseEdid(edid);
    if (tv) return tv;
  }
  return null;
}

/**
 * Whether a display is connected to an HDMI port, which a TV that is off or
 * unplugged can leave untrue. Null when that cannot be told.
 */
export function readDisplay(root: string): Promise<boolean | null> {
  return inTime(lookForDisplay(root), PATIENCE_MS);
}

async function lookForDisplay(root: string): Promise<boolean | null> {
  const names = await readdir(join(root, "sys/class/drm")).catch(() => []);
  const states = await Promise.all(
    names
      .filter((name) => name.includes("HDMI"))
      .map((name) => readText(root, `sys/class/drm/${name}/status`)),
  );
  if (states.includes("connected")) return true;
  return states.length > 0 && states.every((state) => state === "disconnected") ? false : null;
}

/**
 * The time zone the system is set to. Read from the card each time: Node keeps
 * the one it started with.
 */
export async function readTimeZone(root: string): Promise<string | null> {
  const link = await readlink(join(root, "etc/localtime")).catch(() => null);
  const zone = link && /zoneinfo\/(.+?)\/?$/.exec(link.replaceAll("\\", "/"))?.[1];
  return zone || (await readText(root, "etc/timezone"));
}

/** Answers a function that reads the Pi as it is now. */
export function createReporter({
  root,
  dataDir,
  serial,
  version = PLAYER_VERSION,
  run = runProgram,
  interfaces = os.networkInterfaces,
  patienceMs = PATIENCE_MS,
}: {
  root: string;
  dataDir: string;
  serial: string;
  version?: string;
  run?: Run;
  interfaces?: typeof os.networkInterfaces;
  /** How long each reading is waited for. */
  patienceMs?: number;
}) {
  return async (): Promise<Omit<DeviceReport, "screenId" | "failedVersion">> => {
    const wait = <T>(reading: Promise<T>) => inTime(reading, patienceMs);
    const [release, model, temperatureC, throttled, freeBytes, tv] = await Promise.all([
      wait(readText(root, "etc/os-release")),
      wait(readText(root, "sys/firmware/devicetree/base/model")),
      wait(readTemperature(root)),
      wait(readThrottled(run)),
      wait(readFreeBytes(dataDir)),
      wait(readTv(root)),
    ]);
    return {
      serial,
      model: model ?? "unknown",
      osVersion:
        /^PRETTY_NAME="?(.*?)"?$/m.exec(release ?? "")?.[1] || `${os.type()} ${os.release()}`,
      playerVersion: version,
      uptimeSeconds: os.uptime(),
      temperatureC,
      throttled,
      freeBytes,
      memoryBytes: os.totalmem(),
      network: readNetwork(interfaces) ?? { type: "none", ip: null },
      tv,
    };
  };
}
