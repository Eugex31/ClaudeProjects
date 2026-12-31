// The player's root helper. systemd runs it with `requests` when the player has
// left some, and with `trial` at each start of the Pi. It is not part of a
// release: a version that does not work cannot break the way back from it.

import { execFile } from "node:child_process";
import { uptime } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { readBootId, readDisplay } from "../agent/report";
import { runRequests } from "./actions";
import { flushHandle, serverReachable, watchTrial, type Run } from "./trial";

/** Longer than nmcli waits for a network. */
const COMMAND_TIMEOUT_MS = 2 * 60_000;

const run: Run = (command, args) =>
  promisify(execFile)(command, args, { timeout: COMMAND_TIMEOUT_MS });

async function main(mode: string | undefined): Promise<void> {
  const deps = {
    appDir: dirname(fileURLToPath(import.meta.url)),
    dataDir: process.env.LYNESIGN_PLAYER_DATA || "/var/lib/lynesign-player",
    stateDir: process.env.LYNESIGN_PLAYER_HELPER || "/var/lib/lynesign-player-helper",
    bootId: await readBootId("/"),
    run,
    flush: flushHandle,
  };

  if (mode === "requests") {
    await runRequests({ ...deps, zoneinfoDir: "/usr/share/zoneinfo", uptime });
  } else if (mode === "trial") {
    await watchTrial({
      ...deps,
      uptime,
      display: () => readDisplay("/"),
      now: () => performance.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      reachable: (server) => serverReachable(server),
    });
  } else {
    throw new Error("Usage: node helper.mjs requests|trial");
  }
}

main(process.argv[2]).catch((err) => {
  console.error("The helper failed.", err);
  process.exitCode = 1;
});
