// The program that runs on the Pi: restores the pairing, serves the player page
// and keeps checking in. An enrolled Pi also reports to LyneSign once a minute.

import { statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createAgent } from "./agent";
import { createFleet } from "./fleet";
import { createLocalServer } from "./local-server";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createReporter, readDisplay, readSerial, readTimeZone } from "./report";
import { createStore } from "./store";
import { createWifi } from "./wifi";

/** Set by build.mjs. */
declare const __SERVER_URL__: string;
const SERVER_URL = typeof __SERVER_URL__ === "string" ? __SERVER_URL__ : "";
const CHECK_IN_SECONDS = 60;

const dataDir = process.env.LYNESIGN_PLAYER_DATA || "/var/lib/lynesign-player";
const helperDir = process.env.LYNESIGN_PLAYER_HELPER || "/var/lib/lynesign-player-helper";
const port = Number(process.env.LYNESIGN_PLAYER_PORT || 8123);
const pageDir =
  process.env.LYNESIGN_PLAYER_PAGE || join(dirname(fileURLToPath(import.meta.url)), "page");

async function main(): Promise<void> {
  const mediaDir = join(dataDir, "media");
  const media = createMediaCache(mediaDir, {
    fetch,
    // Asked only during a download, when the directory exists.
    freeBytes: async () => {
      const { bavail, bsize } = await statfs(mediaDir);
      return bavail * bsize;
    },
  });
  const store = createStore(dataDir);
  const agent = createAgent({
    store,
    queue: createQueue(join(dataDir, "queue")),
    media,
    fetch,
    now: () => new Date(),
    uptime: () => performance.now(),
  });
  await agent.load();

  const serial = await readSerial("/", process.env);
  const wifi = createWifi({ dataDir, helperDir });
  const fleet = createFleet({
    agent,
    store,
    dataDir,
    helperDir,
    fetch,
    serial,
    builtInUrl: SERVER_URL,
    report: createReporter({ root: "/", dataDir, serial: serial ?? "" }),
    timeZone: () => readTimeZone("/"),
    display: () => readDisplay("/"),
    connected: wifi.connected,
    exit: () => {
      console.log("Restarting, as LyneSign asked.");
      process.exit(0);
    },
  });
  await fleet.load();

  // A port that is taken ends the program, and the system starts it again.
  createLocalServer(agent, media, pageDir, fleet, wifi).listen(port, "127.0.0.1", () => {
    console.log(`The player is listening on http://127.0.0.1:${port}.`);

    // Separate timers, so that a slow answer to one does not delay the other.
    repeat("Checking in", () => agent.syncOnce());
    repeat("Sending the heartbeat", () => agent.heartbeatOnce());
    repeat("Reporting to LyneSign", () => fleet.checkInOnce(), () => CHECK_IN_SECONDS);
  });

  /** Runs a task, then again after the interval, for as long as the program runs. */
  function repeat(
    what: string,
    task: () => Promise<void>,
    seconds: () => number = () => agent.pollSeconds(),
  ): void {
    void task()
      .catch((err) => console.error(`${what} failed.`, err))
      .then(() => setTimeout(() => repeat(what, task, seconds), seconds() * 1000));
  }
}

main().catch((err) => {
  console.error("The player could not start.", err);
  process.exit(1);
});
