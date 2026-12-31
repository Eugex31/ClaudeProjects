import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncResponse } from "../shared/protocol";
import { createAgent } from "./agent";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createStore } from "./store";

const SERVER = "http://server.test";
/** Monday 4 January 2027, 17:59 in Houston, a minute before closing. */
const BEFORE_CLOSING = new Date("2027-01-04T23:59:00.000Z");
const HOURS = {
  timeZone: "America/Chicago",
  week: [null, [600, 1080], null, null, null, null, null],
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-sleep-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 60));
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A player whose server says it is this time and sends these hours. */
async function start(...sent: [hours?: unknown]) {
  // A default would also replace the `undefined` of a server that sends none.
  const hours = sent.length === 0 ? HOURS : sent[0];
  const server = {
    hours,
    serverTime: BEFORE_CLOSING.getTime() as number | null,
    down: false,
    uptime: 0,
    heartbeats: [] as { nowPlaying: { source: string }; asleep: boolean }[],
  };
  const answer = (body: unknown) =>
    Response.json(body, {
      headers: server.serverTime === null ? { date: "" } : { date: new Date(server.serverTime).toUTCString() },
    });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (server.down) throw new TypeError("fetch failed");
    const url = new URL(String(input));
    if (url.origin !== SERVER) return new Response("picture");
    if (url.pathname === "/api/player/pair") {
      return answer({ deviceToken: "t", screenId: "cscreen00000001", pollIntervalSeconds: 20 });
    }
    if (url.pathname === "/api/player/heartbeat") {
      server.heartbeats.push(JSON.parse(String(init!.body)));
      return answer({ ok: true });
    }
    if (url.pathname !== "/api/player/sync") return answer({ accepted: 0 });
    const response: SyncResponse = {
      screenId: "cscreen00000001",
      pollIntervalSeconds: 20,
      source: "playlist",
      campaign: null,
      schedule: null,
      playlist: {
        id: "cplaylist000001",
        items: [
          {
            id: "item1",
            mediaAssetId: "cwebpage0000001",
            kind: "WEB",
            url: "http://site.test/",
            durationSeconds: 10,
            mimeType: null,
            width: null,
            height: null,
          },
        ],
      },
      canvas: null,
      hours: server.hours,
    };
    return answer(response);
  };

  const launch = () =>
    createAgent({
      store: createStore(dir),
      queue: createQueue(join(dir, "queue")),
      media: createMediaCache(join(dir, "media"), {
        fetch,
        freeBytes: async () => 10 ** 12,
        reserveBytes: 0,
      }),
      fetch,
      now: () => new Date(),
      uptime: () => server.uptime,
    });
  const agent = launch();
  await agent.load();
  await agent.pair(SERVER, "CODE");
  await agent.syncOnce();
  return { agent, server, launch };
}

const minutes = (n: number) => n * 60_000;

function asleep(agent: ReturnType<typeof createAgent>) {
  const state = agent.state();
  return state.status === "ready" && state.asleep === true;
}

describe("working hours on the player", () => {
  it("is awake during them and asleep from closing", async () => {
    const { agent, server } = await start();
    expect([agent.power(), asleep(agent)]).toEqual(["wake", false]);

    server.uptime = minutes(1);
    expect([agent.power(), asleep(agent)]).toEqual(["sleep", true]);
  });

  it("keeps the hours when the internet is gone", async () => {
    const { agent, server } = await start();
    server.down = true;
    await agent.syncOnce();

    server.uptime = minutes(2);
    expect(agent.power()).toBe("sleep");
  });

  it("stays on after a start with no internet, not knowing the time", async () => {
    const { server, launch } = await start();
    server.down = true;
    server.uptime = minutes(5);
    const restarted = launch();
    await restarted.load();

    expect([restarted.power(), asleep(restarted)]).toEqual(["on", false]);
  });

  it("stays on when the server gives no time", async () => {
    const { server, launch } = await start();
    server.serverTime = null;
    server.uptime = minutes(5);
    const restarted = launch();
    await restarted.load();
    await restarted.syncOnce();

    expect(restarted.power()).toBe("on");
  });

  it.each([
    ["none", null],
    ["left out", undefined],
    ["not readable", { timeZone: "Mars/Base", week: HOURS.week }],
    ["half", { timeZone: "America/Chicago" }],
  ])("stays on with hours that are %s", async (_what, hours) => {
    const { agent, server } = await start(hours);
    server.uptime = minutes(10);
    expect(agent.power()).toBe("on");
    expect(agent.state()).toMatchObject({ content: { kind: "playlist" } });
  });

  it("takes new hours from the next check-in", async () => {
    const { agent, server } = await start();
    server.uptime = minutes(1);
    server.serverTime = BEFORE_CLOSING.getTime() + minutes(1);
    server.hours = null;
    await agent.syncOnce();

    expect(agent.power()).toBe("on");
  });

  it("says it shows nothing while asleep", async () => {
    const { agent, server } = await start();
    agent.pagePolled("content");
    await agent.heartbeatOnce();
    server.uptime = minutes(1);
    server.serverTime = BEFORE_CLOSING.getTime() + minutes(1);
    agent.pagePolled("content");
    await agent.heartbeatOnce();

    expect(server.heartbeats.map((beat) => beat.nowPlaying.source)).toEqual(["playlist", "none"]);
    expect(server.heartbeats.map((beat) => beat.asleep)).toEqual([false, true]);
  });
});
