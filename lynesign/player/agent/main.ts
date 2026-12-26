// The program that runs on the Pi: restores the pairing, serves the player page
// and keeps checking in.

import { statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createAgent } from "./agent";
import { createLocalServer } from "./local-server";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createStore } from "./store";

const dataDir = process.env.LYNESIGN_PLAYER_DATA || "/var/lib/lynesign-player";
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
  const agent = createAgent({
    store: createStore(dataDir),
    queue: createQueue(join(dataDir, "queue")),
    media,
    fetch,
    now: () => new Date(),
    uptime: () => performance.now(),
  });
  await agent.load();

  // A port that is taken ends the program, and the system starts it again.
  createLocalServer(agent, media, pageDir).listen(port, "127.0.0.1", () => {
    console.log(`The player is listening on http://127.0.0.1:${port}.`);

    // Separate timers, so that a slow answer to one does not delay the other.
    repeat("Checking in", () => agent.syncOnce());
    repeat("Sending the heartbeat", () => agent.heartbeatOnce());
  });

  /** Runs a task, then again after the poll interval, for as long as the program runs. */
  function repeat(what: string, task: () => Promise<void>): void {
    void task()
      .catch((err) => console.error(`${what} failed.`, err))
      .then(() => setTimeout(() => repeat(what, task), agent.pollSeconds() * 1000));
  }
}

main().catch((err) => {
  console.error("The player could not start.", err);
  process.exit(1);
});
