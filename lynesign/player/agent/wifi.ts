// The Wi-Fi of the Pi: whether it has a network, what is in range, and joining
// one. Anyone may list networks, so the agent asks nmcli itself. Joining takes
// root, so the helper is asked, with a request file that holds the password
// until the helper takes it. The password is never logged.

import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Network } from "../shared/protocol";
import { newRequestId, requestHelper } from "./fleet";
import type { Run } from "./report";
import { createStore } from "./store";

/** A scan can take several seconds. */
const LIST_TIMEOUT_MS = 15_000;
/** Longer than the helper lets nmcli try, which is 2 minutes. */
const ANSWER_MS = 150_000;
const LOOK_MS = 500;
/** Addresses a Pi gives itself, which lead nowhere. */
const LOCAL_ONLY = /^(169\.254\.|fe80:)/i;
const CONTROL = /[\x00-\x1f\x7f]/;

const runProgram: Run = async (command, args) =>
  (await promisify(execFile)(command, args, { timeout: LIST_TIMEOUT_MS })).stdout;

export function createWifi({
  dataDir,
  helperDir,
  run = runProgram,
  interfaces = os.networkInterfaces,
  uptime = () => performance.now(),
  sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  dataDir: string;
  /** Where the root helper says what it has done. */
  helperDir: string;
  run?: Run;
  interfaces?: typeof os.networkInterfaces;
  /** Milliseconds on a clock that never jumps. */
  uptime?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) {
  /** Waits for the helper to say how this request went. Null when it does not. */
  async function answerTo(id: string): Promise<boolean | null> {
    const helper = createStore(helperDir);
    const until = uptime() + ANSWER_MS;
    while (uptime() < until) {
      await sleep(LOOK_MS);
      const result = await helper
        .readJson<{ id?: unknown; ok?: unknown }>("result.json")
        .catch(() => null);
      if (result?.id === id) return result.ok === true;
    }
    return null;
  }

  return {
    /** Whether a cable or Wi-Fi has given the Pi an address. */
    connected(): boolean {
      return Object.values(interfaces()).some((addresses) =>
        addresses?.some((a) => !a.internal && !LOCAL_ONLY.test(a.address)),
      );
    },

    /** The networks in range, strongest first, each name once. */
    async networks(): Promise<Network[]> {
      const printed = await run("nmcli", ["-t", "-f", "SIGNAL,SSID", "device", "wifi", "list"]);
      const found = printed.split("\n").flatMap((line) => {
        const [, signal, name] = /^(\d+):(.+)$/.exec(line) ?? [];
        // nmcli puts a backslash before a colon or a backslash of the name.
        return name ? [{ ssid: name.replace(/\\(.)/g, "$1"), signal: Number(signal) }] : [];
      });
      found.sort((a, b) => b.signal - a.signal);
      return found.filter(({ ssid }, at) => found.findIndex((n) => n.ssid === ssid) === at);
    },

    /** Joins a network. Answers once the Pi is connected, or cannot be. */
    async connect(ssid: string, password: string): Promise<{ ok: true } | { error: string }> {
      const problem = check(ssid, password);
      if (problem !== null) return { error: problem };

      const id = newRequestId();
      const request = join(dataDir, "requests", `${id}.json`);
      try {
        await requestHelper(dataDir, { id, action: "wifi", ssid, password });
        const joined = await answerTo(id);
        if (joined === null) return { error: "The player did not answer. Try again." };
        return joined ? { ok: true } : { error: "That password did not work." };
      } finally {
        // The helper has taken it, unless it never ran.
        await rm(request, { force: true });
        await rm(`${request}.tmp`, { force: true });
      }
    },
  };
}

/** Why a name or password cannot be right, or null. */
function check(ssid: string, password: string): string | null {
  const named =
    ssid !== "" && Buffer.byteLength(ssid) <= 32 && !CONTROL.test(ssid) && !ssid.startsWith("-");
  if (!named) return "That network name cannot be used.";
  // Empty for an open network.
  const keyed =
    password === "" || (password.length >= 8 && password.length <= 63 && !CONTROL.test(password));
  return keyed ? null : "A Wi-Fi password has 8 to 63 characters. Leave it empty if there is none.";
}
