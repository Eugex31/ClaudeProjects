import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TriviaPlan } from "../../src/lib/trivia/types";
import type { BreakPlan } from "../../src/lib/breaks/types";
import type { NetworkAd, NetworkPlan } from "../../src/lib/network/types";
import type { CanvasManifest } from "../../src/lib/player/canvas-manifest";
import type { ManifestItem } from "../../src/lib/player/manifest";
import { playbackBatchSchema, type PlaybackEventInput } from "../../src/lib/validation/analytics";
import { heartbeatSchema } from "../../src/lib/validation/heartbeat";
import type { SyncResponse } from "../shared/protocol";
import { createAgent, type AgentState } from "./agent";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createStore } from "./store";

const SERVER = "http://server.test";
const TOKEN = "secret-device-token";
const SCREEN = "cscreen00000001";
const PLAYLIST = "cplaylist000001";
const CAMPAIGN = "ccampaign000001";
const CANVAS = "ccanvas00000001";
const IMG1 = "cimage000000001";
const IMG2 = "cimage000000002";
const IMG3 = "cimage000000003";
const NOW = new Date("2026-12-26T12:00:00.000Z");

let dir: string;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-agent-"));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await quiet(); // background work must not outlive its directory
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const json = (status: number, body: unknown) => Response.json(body, { status });
const problem = (status: number, type: string) => json(status, { type, title: type });

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

function image(mediaAssetId: string, sig = 1): ManifestItem {
  return {
    id: `item-${mediaAssetId}`,
    mediaAssetId,
    kind: "IMAGE",
    url: `http://files.test/${mediaAssetId}?sig=${sig}`,
    durationSeconds: 10,
    mimeType: "image/png",
    width: 1920,
    height: 1080,
  };
}

function web(url: string): ManifestItem {
  return { ...image("cwebpage0000001"), kind: "WEB", url, mimeType: null };
}

function playing(items: ManifestItem[], over: Partial<SyncResponse> = {}): SyncResponse {
  return {
    screenId: SCREEN,
    pollIntervalSeconds: 30,
    source: "playlist",
    campaign: null,
    schedule: null,
    playlist: { id: PLAYLIST, items },
    canvas: null,
    ...over,
  };
}

const nothing = playing([], { source: "none", playlist: null });

function canvasOf(sig = 1): SyncResponse {
  const url = (id: string) => `http://files.test/${id}?sig=${sig}`;
  const canvas: CanvasManifest = {
    id: CANVAS,
    name: "Lobby",
    revision: 1,
    width: 1920,
    height: 1080,
    background: { color: null, imageUrl: url(IMG1), mediaAssetId: IMG1 },
    panels: [
      {
        id: "panel1",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        zIndex: 0,
        noScroll: false,
        frames: [
          { id: "f1", durationSeconds: 5, kind: "image", image: { url: url(IMG2), mediaAssetId: IMG2, mode: null } },
          { id: "f2", durationSeconds: 5, kind: "video", video: { url: url(IMG3), mediaAssetId: IMG3, durationSeconds: 5 } },
          { id: "f3", durationSeconds: 5, kind: "web", web: { url: "http://site.test/" } },
        ],
      },
    ],
  };
  return playing([], { source: "canvas", playlist: null, canvas });
}

/** A server and its file store behind one fetch. Any part can be replaced. */
function setup() {
  const server = {
    pair: async (): Promise<Response> =>
      json(200, { deviceToken: TOKEN, screenId: SCREEN, pollIntervalSeconds: 20 }),
    sync: async (): Promise<Response> => json(200, nothing),
    heartbeat: async (): Promise<Response> => json(200, { ok: true }),
    events: async (batch: PlaybackEventInput[]): Promise<Response> =>
      json(200, { accepted: batch.length, duplicates: 0, dropped: 0 }),
    file: async (url: URL): Promise<Response> => file(url.pathname),
    free: 10 ** 12,
    /** The monotonic clock, in milliseconds. */
    uptime: 0,
    heartbeats: [] as unknown[],
    batches: [] as PlaybackEventInput[][],
    files: [] as string[],
    serve(response: SyncResponse) {
      server.sync = async () => json(200, response);
    },
    goOffline() {
      const down = async () => {
        throw new TypeError("fetch failed");
      };
      Object.assign(server, { pair: down, sync: down, heartbeat: down, events: down, file: down });
    },
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== SERVER) {
      server.files.push(`${url.pathname.slice(1)}${url.search}`);
      return server.file(url);
    }
    switch (url.pathname) {
      case "/api/player/pair":
        return server.pair();
      case "/api/player/sync":
        return server.sync();
      case "/api/player/heartbeat":
        server.heartbeats.push(JSON.parse(String(init!.body)));
        return server.heartbeat();
      default: {
        const { events } = JSON.parse(String(init!.body)) as { events: PlaybackEventInput[] };
        server.batches.push(events);
        return server.events(events);
      }
    }
  };

  /** A program start on the same card. */
  function start() {
    const store = createStore(dir);
    const queue = createQueue(join(dir, "queue"));
    const media = createMediaCache(join(dir, "media"), {
      fetch,
      freeBytes: async () => server.free,
      reserveBytes: 0,
    });
    const agent = createAgent({
      store,
      queue,
      media,
      fetch,
      now: () => NOW,
      uptime: () => server.uptime,
    });
    return { agent, store, queue, media };
  }

  return { server, start };
}

function file(body = "picture"): Response {
  return new Response(body, {
    headers: { "content-type": "image/png", "content-length": String(body.length) },
  });
}

type Agent = ReturnType<typeof createAgent>;

async function startPaired() {
  const { server, start } = setup();
  const parts = start();
  await parts.agent.load();
  expect(await parts.agent.pair(SERVER, "CODE")).toEqual({ ok: true });
  parts.agent.pagePolled("content");
  return { server, start, ...parts };
}

function ready(agent: Agent) {
  const state = agent.state();
  if (state.status !== "ready") throw new Error("The player is not paired.");
  return state;
}

function urls(state: AgentState): string[] {
  if (state.status !== "ready" || state.content.kind !== "playlist") return [];
  return state.content.items.map((item) => item.url);
}

const local = (...ids: string[]) => ids.map((id) => `/media/${id}`);

/** Checks in and waits until the screen shows these urls. */
async function syncUntil(agent: Agent, expected: string[]) {
  await agent.syncOnce();
  await vi.waitFor(() => expect(urls(agent.state())).toEqual(expected));
}

/** Checks in again and again, as the player does, until the screen shows these urls. */
const keepSyncingUntil = (agent: Agent, expected: string[]) =>
  vi.waitFor(async () => {
    await agent.syncOnce();
    expect(urls(agent.state())).toEqual(expected);
  });

const mediaFiles = async () => (await readdir(join(dir, "media")).catch(() => [])).sort();

/** Lets everything already under way that does not wait on a gate finish. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

const report = (contentKey: string, mediaAssetId: string | null = IMG1) => ({
  contentKey,
  mediaAssetId,
  startedAt: "2026-12-26T11:59:50.000Z",
  durationSeconds: 10,
});

describe("pairing", () => {
  it("returns a plain message for a wrong code and an unreachable server", async () => {
    const { server, start } = setup();
    const { agent } = start();
    await agent.load();
    const unreachable = {
      error: "The server could not be reached. Check the address and the network.",
    };

    server.pair = async () => problem(404, "not_found");
    expect(await agent.pair(SERVER, "WRONG")).toEqual({
      error: "That pairing code was not recognized.",
    });
    server.pair = async () => problem(429, "too_many_tries");
    expect(await agent.pair(SERVER, "CODE")).toEqual({
      error: "Too many tries. Wait 15 minutes and try again.",
    });
    server.pair = async () => new Response("<html></html>");
    expect(await agent.pair(SERVER, "CODE")).toEqual(unreachable);
    server.goOffline();
    expect(await agent.pair(SERVER, "CODE")).toEqual(unreachable);
    expect(await agent.pair("not an address", "CODE")).toEqual(unreachable);
    expect(agent.state()).toEqual({ status: "unpaired", serverUrl: "" });
    expect(agent.pollSeconds()).toBe(60);
  });

  it("is ready after pairing and still paired after a restart", async () => {
    const { agent, start } = await startPaired();

    expect(ready(agent)).toMatchObject({ online: true, content: { kind: "idle" } });
    expect(agent.pollSeconds()).toBe(20);

    const restarted = start().agent;
    await restarted.load();
    expect(restarted.state().status).toBe("ready");
    expect(restarted.pollSeconds()).toBe(20);
  });

  it("does not pair again while paired", async () => {
    const { agent, server } = await startPaired();
    server.pair = vi.fn(server.pair);

    expect(await agent.pair(SERVER, "OTHER")).toEqual({ error: "This player is already paired." });
    expect(server.pair).not.toHaveBeenCalled();
  });

  it("unpairs only on a 401 unauthorized problem", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await agent.aired(report(ready(agent).contentKey));

    const harmless = [
      () => new Response("<html></html>", { status: 401 }),
      () => json(401, { type: "login_required" }),
      () => problem(403, "forbidden"),
      () => problem(404, "not_found"),
      () => problem(500, "internal_error"),
    ];
    for (const answer of harmless) {
      server.sync = server.heartbeat = async () => answer();
      await agent.syncOnce();
      await agent.heartbeatOnce();
      expect(urls(agent.state())).toEqual(local(IMG1));
    }

    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();

    expect(agent.state()).toEqual({ status: "unpaired", serverUrl: SERVER });
    expect(agent.pollSeconds()).toBe(60);
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));
    expect(await readdir(join(dir, "queue"))).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual(["media", "queue", "settings.json"]);
  });

  it("unpairs when a heartbeat or a batch of records is answered with 401 unauthorized", async () => {
    for (const route of ["heartbeat", "events"] as const) {
      const { agent, server } = await startPaired();
      server.serve(playing([image(IMG1)]));
      await syncUntil(agent, local(IMG1));
      await agent.aired(report(ready(agent).contentKey));
      server[route] = async () => problem(401, "unauthorized");

      await agent.heartbeatOnce();

      await vi.waitFor(() => expect(agent.state().status).toBe("unpaired"));
      await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));
    }
  });

  it("does not wait for a download to unpair, and its end does not bring content back", async () => {
    const { agent, server, start } = await startPaired();
    const download = gate();
    server.file = async () => {
      await download.opened;
      return file();
    };
    server.serve(playing([image(IMG1), image(IMG2)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(1));

    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();
    expect(agent.state().status).toBe("unpaired");

    download.open();
    await quiet();
    expect(agent.state().status).toBe("unpaired");
    expect(server.files).toHaveLength(1);
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));
    expect(await start().store.readJson("content.json")).toBeNull();
  });

  it("downloads afresh when paired again during an old download of the same content", async () => {
    const { agent, server } = await startPaired();
    const download = gate();
    server.file = async () => {
      await download.opened;
      return file();
    };
    server.serve(playing([image(IMG1)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(1));
    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();

    server.serve(playing([image(IMG1)]));
    expect(await agent.pair(SERVER, "CODE2")).toEqual({ ok: true });
    await agent.syncOnce();
    download.open();

    await vi.waitFor(() => expect(urls(agent.state())).toEqual(local(IMG1)));
    expect(server.files).toHaveLength(2);
    expect(await mediaFiles()).toEqual([IMG1, `${IMG1}.json`]);
  });

  it("ignores the answer to a request made before pairing again", async () => {
    const { agent, server } = await startPaired();
    const slow = gate();
    server.heartbeat = async () => {
      await slow.opened;
      return problem(401, "unauthorized");
    };
    const heartbeat = agent.heartbeatOnce();
    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();
    await agent.pair(SERVER, "CODE2");

    slow.open();
    await heartbeat;

    expect(agent.state().status).toBe("ready");
  });

  it("saves a new pairing only after the old one is erased", async () => {
    const { agent, server, store, start } = await startPaired();
    const slow = gate();
    const remove = store.remove;
    vi.spyOn(store, "remove").mockImplementation(async (name) => {
      await slow.opened;
      return remove(name);
    });
    server.sync = async () => problem(401, "unauthorized");
    const sync = agent.syncOnce();
    await vi.waitFor(() => expect(agent.state().status).toBe("unpaired"));

    const pair = agent.pair(SERVER, "CODE2");
    await quiet();
    slow.open();
    await Promise.all([sync, pair]);

    const restarted = start().agent;
    await restarted.load();
    expect(restarted.state().status).toBe("ready");
  });

  it("finishes erasing after a power cut and never shows a leftover to a new pairing", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await vi.waitFor(async () => expect(await readdir(dir)).toContain("content.json"));
    await quiet();
    await rm(join(dir, "device.json"));

    const restarted = start().agent;
    await restarted.load();

    expect(restarted.state()).toEqual({ status: "unpaired", serverUrl: SERVER });
    expect(await readdir(dir)).not.toContain("content.json");
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));
  });

  it("never puts the device token in the state or the log", async () => {
    const { agent, server, store } = await startPaired();
    vi.spyOn(store, "writeJson").mockRejectedValue(new Error("read only"));
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    server.goOffline();
    await agent.heartbeatOnce();
    await quiet();

    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify([agent.state(), logged.mock.calls.map(String)])).not.toContain(TOKEN);
  });
});

describe("content", () => {
  it("keeps playing and reports offline when unreachable", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const before = ready(agent);
    expect(before.online).toBe(true);

    server.goOffline();
    await agent.syncOnce();
    await agent.syncOnce();
    expect(agent.state()).toEqual({ ...before, online: false });

    server.heartbeat = async () => json(200, { ok: true });
    await agent.heartbeatOnce();
    expect(ready(agent).online).toBe(true);
  });

  it("loads the last content at start with no network", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1), web("http://site.test/")]));
    await syncUntil(agent, [...local(IMG1), "http://site.test/"]);
    const before = ready(agent);
    await vi.waitFor(async () => expect(await readdir(dir)).toContain("content.json"));
    await quiet();
    server.goOffline();

    const restarted = start().agent;
    await restarted.load();
    expect(restarted.state()).toEqual({ ...before, online: false });
    await restarted.syncOnce();
    expect(restarted.state()).toEqual({ ...before, online: false });
  });

  it("starts with nothing to show when the saved content cannot be read", async () => {
    const { start } = await startPaired();
    await writeFile(join(dir, "content.json"), '{"playlist":{}}');

    const { agent } = start();
    await agent.load();

    expect(ready(agent).content).toEqual({ kind: "idle" });
  });

  it("does not switch until every file is downloaded", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    server.file = async (url) => (url.pathname.includes(IMG3) ? json(503, {}) : file());

    server.serve(playing([image(IMG2), image(IMG3)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(3));
    await quiet();
    expect(urls(agent.state())).toEqual(local(IMG1));
    expect(await mediaFiles()).toContain(IMG1);

    server.file = async () => file();
    await keepSyncingUntil(agent, local(IMG2, IMG3));
    await vi.waitFor(async () => expect(await mediaFiles()).not.toContain(IMG1));
    expect(server.files.filter((f) => f.startsWith(IMG2))).toHaveLength(1);
  });

  it("ignores a changed signature and keeps the same contentKey", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1, 1)]));
    await syncUntil(agent, local(IMG1));
    const { contentKey } = ready(agent);

    server.serve(playing([image(IMG1, 2)]));
    await syncUntil(agent, local(IMG1));
    await quiet();
    expect(ready(agent).contentKey).toBe(contentKey);
    expect(server.files).toHaveLength(1);

    server.serve(playing([{ ...image(IMG1, 2), durationSeconds: 20 }]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(ready(agent).contentKey).not.toBe(contentKey));
  });

  it("changes the contentKey with a web address and never downloads a web page", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([web("http://site.test/a")]));
    await syncUntil(agent, ["http://site.test/a"]);
    const { contentKey } = ready(agent);

    server.serve(playing([web("http://site.test/b")]));
    await syncUntil(agent, ["http://site.test/b"]);

    expect(ready(agent).contentKey).not.toBe(contentKey);
    expect(server.files).toEqual([]);
  });

  it("points every canvas picture and video at the card", async () => {
    const { agent, server } = await startPaired();
    server.serve(canvasOf(1));
    await agent.syncOnce();
    await vi.waitFor(() => expect(ready(agent).content.kind).toBe("canvas"));

    const { content, contentKey } = ready(agent);
    if (content.kind !== "canvas") throw new Error("Expected a canvas.");
    expect(content.canvas.background.imageUrl).toBe(`/media/${IMG1}`);
    const [picture, video, site] = content.canvas.panels[0].frames;
    expect(picture.image?.url).toBe(`/media/${IMG2}`);
    expect(video.video?.url).toBe(`/media/${IMG3}`);
    expect(site.web?.url).toBe("http://site.test/");

    server.serve(canvasOf(2));
    await agent.syncOnce();
    await quiet();
    expect(ready(agent).contentKey).toBe(contentKey);
    expect(server.files).toHaveLength(3);
  });

  it("switches to the newest content when it changes during a download", async () => {
    const { agent, server } = await startPaired();
    const download = gate();
    server.file = async (url) => {
      if (url.pathname.includes(IMG1)) await download.opened;
      return file();
    };
    server.serve(playing([image(IMG1), image(IMG2)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(1));

    server.serve(playing([image(IMG3)]));
    await agent.syncOnce();
    download.open();

    await vi.waitFor(() => expect(urls(agent.state())).toEqual(local(IMG3)));
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([IMG3, `${IMG3}.json`]));
    // The rest of the replaced content was never requested.
    expect(server.files).toEqual([`${IMG1}?sig=1`, `${IMG3}?sig=1`]);
  });

  it("asks again with the newest link before leaving a refused file out", async () => {
    const { agent, server } = await startPaired();
    const slow = gate();
    server.file = async (url) => {
      if (url.pathname.includes(IMG2)) await slow.opened;
      return url.search === "?sig=1" && url.pathname.includes(IMG1)
        ? new Response("<Error/>", { status: 403 })
        : file();
    };
    server.serve(playing([image(IMG1, 1), image(IMG2, 1)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(2));
    server.serve(playing([image(IMG1, 2), image(IMG2, 2)]));
    await agent.syncOnce();
    slow.open();

    await vi.waitFor(() => expect(urls(agent.state())).toEqual(local(IMG1, IMG2)));
    expect(server.files).toEqual([`${IMG1}?sig=1`, `${IMG2}?sig=1`, `${IMG1}?sig=2`]);
  });

  it("uses the newest link for a file that is requested late in a download", async () => {
    const { agent, server } = await startPaired();
    const slow = gate();
    server.file = async (url) => {
      if (url.pathname.includes(IMG1)) await slow.opened;
      return file();
    };
    server.serve(playing([image(IMG1, 1), image(IMG2, 1)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(1));
    server.serve(playing([image(IMG1, 2), image(IMG2, 2)]));
    await agent.syncOnce();
    slow.open();

    await vi.waitFor(() => expect(urls(agent.state())).toEqual(local(IMG1, IMG2)));
    expect(server.files).toEqual([`${IMG1}?sig=1`, `${IMG2}?sig=2`]);
  });

  it("still switches when links are replaced during every request for a missing file", async () => {
    const { agent, server } = await startPaired();
    let sig = 1;
    server.sync = async () => json(200, playing([image(IMG1, sig), image(IMG2, sig)]));
    server.file = async (url) => {
      if (url.pathname.includes(IMG2)) return file();
      sig += 1;
      await agent.syncOnce();
      return new Response("<Error/>", { status: 404 });
    };

    await syncUntil(agent, local(IMG2));

    expect(server.files.filter((f) => f.startsWith(IMG1))).toHaveLength(2);
  });

  // A portal answers for the file store too, and an expired link gets a 403.
  const refusals: [string, () => Response][] = [
    [
      "a portal page with status 401",
      () => new Response("<html></html>", { status: 401, headers: { "content-type": "text/html" } }),
    ],
    ["a 403 for an expired link", () => new Response("<Error/>", { status: 403 })],
  ];
  it.each(refusals)("keeps the old content and files on %s with no later sync", async (_, refuse) => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));

    for (const items of [[image(IMG2), image(IMG3)], [image(IMG3)]]) {
      server.serve(playing(items));
      server.file = async (url) => (url.pathname.includes(IMG3) ? refuse() : file());
      const requested = server.files.length;
      await agent.syncOnce();
      await vi.waitFor(() =>
        expect(server.files.slice(requested).join()).toContain(IMG3),
      );
      await quiet();
      server.sync = async () => refuse();
      await agent.syncOnce();
      await agent.syncOnce();
      await quiet();

      expect(urls(agent.state())).toEqual(local(IMG1));
      expect(await mediaFiles()).toContain(IMG1);
    }

    server.serve(playing([image(IMG3, 2)]));
    server.file = async () => file();
    await keepSyncingUntil(agent, local(IMG3));
  });

  it("does not count a sync that began before the refused request", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const refused = gate();
    const slow = gate();
    const download = gate();
    server.file = async (url) => {
      if (url.pathname.includes(IMG2)) {
        await download.opened;
        return file();
      }
      await refused.opened;
      return new Response("<Error/>", { status: 403 });
    };
    server.serve(playing([image(IMG2), image(IMG3)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(2));
    server.sync = async () => {
      await slow.opened;
      return json(200, playing([image(IMG2, 2), image(IMG3, 2)]));
    };
    const sync = agent.syncOnce();
    download.open();
    await vi.waitFor(() => expect(server.files).toHaveLength(3));
    slow.open();
    await sync;
    refused.open();
    await quiet();

    expect(urls(agent.state())).toEqual(local(IMG1));
  });

  it("switches without a missing file once a later sync's link is refused too", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    server.file = async (url) =>
      url.pathname.includes(IMG3) ? new Response("<Error/>", { status: 404 }) : file();
    server.serve(playing([image(IMG2), image(IMG3)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(3));
    await quiet();
    expect(urls(agent.state())).toEqual(local(IMG1));

    await syncUntil(agent, local(IMG2));

    expect(server.files.filter((f) => f.startsWith(IMG3))).toHaveLength(2);
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([IMG2, `${IMG2}.json`]));
  });

  it("leaves a missing file out and requests it again on every later sync", async () => {
    const { agent, server } = await startPaired();
    server.file = async (url) =>
      url.pathname.includes(IMG2) ? new Response("<Error/>", { status: 404 }) : file();
    server.serve(playing([image(IMG1), image(IMG2)]));
    await keepSyncingUntil(agent, local(IMG1));
    const { contentKey } = ready(agent);

    server.file = async () => file();
    await keepSyncingUntil(agent, local(IMG1, IMG2));

    expect(ready(agent).contentKey).toBe(contentKey);
  });

  it("plays from server links and sends lowSpace when the card is full", async () => {
    const { agent, server } = await startPaired();
    server.free = 3;
    server.serve(playing([image(IMG1, 1)]));
    await syncUntil(agent, [image(IMG1, 1).url]);
    await agent.heartbeatOnce();

    server.serve(playing([image(IMG1, 2)]));
    await syncUntil(agent, [image(IMG1, 2).url]);

    server.free = 10 ** 12;
    await keepSyncingUntil(agent, local(IMG1));
    await agent.heartbeatOnce();

    expect(server.heartbeats).toEqual([
      { asleep: false, lowSpace: true, nowPlaying: expect.objectContaining({ source: "playlist" }) },
      { asleep: false, lowSpace: false, nowPlaying: expect.objectContaining({ source: "playlist" }) },
    ]);
  });

  it("shows idle for source none", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    server.serve(nothing);
    await agent.syncOnce();
    await vi.waitFor(() => expect(ready(agent).content).toEqual({ kind: "idle" }));
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));

    await agent.heartbeatOnce();
    expect(server.heartbeats).toEqual([{ asleep: false, lowSpace: false, nowPlaying: { source: "none" } }]);

    const restarted = start().agent;
    await restarted.load();
    expect(ready(restarted).content).toEqual({ kind: "idle" });
  });

  it("reports nothing playing when no file of the content is available", async () => {
    const { agent, server } = await startPaired();
    server.file = async () => new Response("<Error/>", { status: 404 });
    const { contentKey } = ready(agent);
    server.serve(playing([image(IMG1)]));
    await vi.waitFor(async () => {
      await agent.syncOnce();
      expect(ready(agent).contentKey).not.toBe(contentKey);
    });

    await agent.heartbeatOnce();

    expect(ready(agent).content).toEqual({ kind: "idle" });
    expect(server.heartbeats).toEqual([{ asleep: false, lowSpace: false, nowPlaying: { source: "none" } }]);
  });

  it("switches even when the card refuses the write, and saves on a later sync", async () => {
    const { agent, server, store } = await startPaired();
    vi.spyOn(store, "writeJson").mockRejectedValueOnce(new Error("read only"));
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    expect(await readdir(dir)).not.toContain("content.json");

    await vi.waitFor(async () => {
      await agent.syncOnce();
      expect(await readdir(dir)).toContain("content.json");
    });
  });

  it("does not write the content to the card again when only the links change", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1, 1)]));
    await syncUntil(agent, local(IMG1));
    await quiet();
    server.serve(playing([image(IMG1, 2)]));
    await agent.syncOnce();
    await quiet();

    expect(await readFile(join(dir, "content.json"), "utf8")).toContain("sig=1");
  });

  it("joins a sync that is already running", async () => {
    const { agent, server } = await startPaired();
    const slow = gate();
    const sync = vi.fn(async () => {
      await slow.opened;
      return json(200, nothing);
    });
    server.sync = sync;

    const both = Promise.all([agent.syncOnce(), agent.syncOnce()]);
    slow.open();
    await both;

    expect(sync).toHaveBeenCalledTimes(1);
    expect(agent.pollSeconds()).toBe(30);
  });
});

describe("now playing", () => {
  const nowPlaying = (server: { heartbeats: unknown[] }) =>
    (server.heartbeats.at(-1) as { nowPlaying: { source: string } }).nowPlaying;

  it("reports nothing while the page shows the idle screen", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));

    agent.pagePolled("idle");
    await agent.heartbeatOnce();
    expect(nowPlaying(server)).toEqual({ source: "none" });
    expect(heartbeatSchema.safeParse(server.heartbeats.at(-1)).success).toBe(true);

    agent.pagePolled("content");
    await agent.heartbeatOnce();
    expect(nowPlaying(server).source).toBe("playlist");
  });

  it("reports nothing once the page has been silent for more than 15 seconds", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));

    server.uptime = 15_000;
    await agent.heartbeatOnce();
    expect(nowPlaying(server).source).toBe("playlist");

    server.uptime = 15_001;
    await agent.heartbeatOnce();
    expect(nowPlaying(server)).toEqual({ source: "none" });
  });

  it("reports nothing after a start until the page has said what it shows", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await vi.waitFor(async () => expect(await readdir(dir)).toContain("content.json"));
    await quiet();

    const restarted = start().agent;
    await restarted.load();
    await restarted.heartbeatOnce();

    expect(nowPlaying(server)).toEqual({ source: "none" });
  });

  it("counts the page as alive for 60 seconds after its last poll or the start", async () => {
    const { server, start } = setup();
    server.uptime = 500_000;
    const { agent } = start();

    server.uptime = 560_000;
    expect(agent.pageAlive()).toBe(true);
    server.uptime = 560_001;
    expect(agent.pageAlive()).toBe(false);

    agent.pagePolled("idle");
    expect(agent.pageAlive()).toBe(true);
  });
});

describe("the connection", () => {
  const lines = (spy: { mock: { calls: unknown[][] } }, word: string) =>
    spy.mock.calls.map(String).filter((line) => line.includes(word));

  async function withContent() {
    const parts = await startPaired();
    parts.server.serve(playing([image(IMG1)]));
    await syncUntil(parts.agent, local(IMG1));
    return parts;
  }

  const down = async (): Promise<Response> => {
    throw new TypeError("fetch failed");
  };

  it("goes offline only after two failures in a row, and one success ends that", async () => {
    const { agent, server } = await withContent();
    const answer = server.sync;

    server.sync = down;
    await agent.syncOnce();
    expect(ready(agent).online).toBe(true);
    server.sync = answer;
    await agent.syncOnce();
    server.sync = down;
    await agent.syncOnce();
    expect(ready(agent).online).toBe(true);
    server.heartbeat = down;
    await agent.heartbeatOnce();
    expect(ready(agent).online).toBe(false);

    server.sync = answer;
    await agent.syncOnce();
    expect(ready(agent).online).toBe(true);
  });

  it("counts two requests that fail at the same moment once", async () => {
    const { agent, server } = await withContent();
    server.goOffline();

    await Promise.all([agent.syncOnce(), agent.heartbeatOnce()]);

    expect(ready(agent).online).toBe(true);
    await agent.heartbeatOnce();
    expect(ready(agent).online).toBe(false);
  });

  it("checks again after 5 seconds when a check-in first fails", async () => {
    const { agent, server } = await withContent();
    server.serve(playing([image(IMG1)], { pollIntervalSeconds: 30 }));
    await agent.syncOnce();
    expect(agent.pollSeconds()).toBe(30);
    server.goOffline();

    await agent.syncOnce();
    expect(agent.pollSeconds()).toBe(5);
    await agent.syncOnce();
    expect(agent.pollSeconds()).toBe(30);
  });

  it("never changes on a failed batch of play records", async () => {
    const { agent, server } = await withContent();
    await agent.aired(report(ready(agent).contentKey));
    server.events = async () => {
      throw new TypeError("fetch failed");
    };

    for (let attempts = 1; attempts <= 3; attempts++) {
      await agent.heartbeatOnce();
      await vi.waitFor(() => expect(server.batches).toHaveLength(attempts));
      await quiet();
      expect(ready(agent).online).toBe(true);
    }
    expect(agent.pollSeconds()).toBe(30);
  });

  it("logs each change between online and offline once", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    const { agent, server } = await withContent();
    const answer = server.sync;
    logged.mockClear();
    said.mockClear();

    server.sync = down;
    for (let i = 0; i < 4; i++) await agent.syncOnce();
    server.sync = answer;
    for (let i = 0; i < 3; i++) await agent.syncOnce();

    expect(lines(logged, "offline")).toHaveLength(1);
    expect(lines(said, "online")).toHaveLength(1);
  });

  it("logs that it is offline after a start with no network", async () => {
    const { agent, server, start } = await startPaired();
    await agent.syncOnce();
    logged.mockClear();
    server.goOffline();

    const restarted = start().agent;
    await restarted.load();
    for (let i = 0; i < 3; i++) await restarted.syncOnce();

    expect(lines(logged, "offline")).toHaveLength(1);
  });

  it("logs a batch of play records that the server rejects", async () => {
    const { agent, server } = await withContent();
    await agent.aired(report(ready(agent).contentKey));
    server.events = async () => problem(400, "validation");

    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(lines(logged, "dropped")).toHaveLength(1));
    expect(lines(logged, "dropped")[0]).toContain("1 play record");
    expect(lines(logged, "dropped")[0]).toContain("400");
    expect(String(logged.mock.calls)).not.toContain(TOKEN);
  });

  it("never asks to wait longer than an hour", async () => {
    const { server, start } = setup();
    server.pair = async () =>
      json(200, { deviceToken: TOKEN, screenId: SCREEN, pollIntervalSeconds: 10_000_000 });
    const { agent } = start();
    await agent.load();

    await agent.pair(SERVER, "CODE");

    expect(agent.pollSeconds()).toBe(3600);
  });
});

describe("a card that refuses to save the content", () => {
  it("keeps the files of the saved and the new content and deletes the rest", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await vi.waitFor(async () => expect(await readdir(dir)).toContain("content.json"));
    await quiet();

    const restarted = start();
    await restarted.agent.load();
    await writeFile(join(dir, "media", IMG3), "left over");
    vi.spyOn(restarted.store, "writeJson").mockRejectedValue(new Error("no space left"));
    server.serve(playing([image(IMG2)]));
    await syncUntil(restarted.agent, local(IMG2));

    await vi.waitFor(async () =>
      expect(await mediaFiles()).toEqual([IMG1, `${IMG1}.json`, IMG2, `${IMG2}.json`]),
    );
    expect(await restarted.store.readJson("content.json")).toMatchObject({
      playlist: { items: [{ mediaAssetId: IMG1 }] },
    });
  });
});

describe("reporting", () => {
  it("keeps sending heartbeats while a download is running", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const download = gate();
    server.file = async () => {
      await download.opened;
      return file();
    };
    server.serve(playing([image(IMG2)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(server.files).toHaveLength(2));

    await agent.heartbeatOnce();
    await agent.syncOnce();
    await agent.heartbeatOnce();

    expect(server.heartbeats).toHaveLength(2);
    for (const body of server.heartbeats) {
      expect(heartbeatSchema.parse(body)).toEqual({
        asleep: false,
        lowSpace: false,
        nowPlaying: {
          source: "playlist",
          playlistId: PLAYLIST,
          campaignId: null,
          scheduleRuleId: null,
          canvasId: null,
        },
      });
    }
    download.open();
    await vi.waitFor(() => expect(urls(agent.state())).toEqual(local(IMG2)));
  });

  it("stamps events with screen, source and content ids", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)], { source: "campaign", campaign: { id: CAMPAIGN } }));
    await syncUntil(agent, local(IMG1));

    await agent.aired({ ...report(ready(agent).contentKey), durationSeconds: 9.6 });
    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    const [batch] = server.batches;
    expect(playbackBatchSchema.safeParse({ events: batch }).success).toBe(true);
    expect(batch).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        screenId: SCREEN,
        source: "campaign",
        campaignId: CAMPAIGN,
        playlistId: PLAYLIST,
        scheduleRuleId: null,
        canvasId: null,
        mediaAssetId: IMG1,
        airedAt: "2026-12-26T11:59:50.000Z",
        durationSeconds: 10,
      },
    ]);
  });

  /** A check-in answer that says what time the server has, as every real one does. */
  const answeredAt = (time: string) => async () =>
    Response.json({ ok: true }, { headers: { date: new Date(time).toUTCString() } });

  // A Pi 4 has no clock battery: it starts with an old time until the network gives the right one.
  it("times a record by the server's clock when the Pi's clock is behind", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));

    // Ten seconds on screen, over at 20 s. The Pi thought it was 11:55.
    server.uptime = 20_000;
    await agent.aired({
      ...report(ready(agent).contentKey),
      startedAt: "2026-12-26T11:55:00.000Z",
    });
    // Sent at 100 s, 90 s after it began, when the server says 12:05:00.
    server.uptime = 100_000;
    server.heartbeat = answeredAt("2026-12-26T12:05:00.000Z");
    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toEqual([
      {
        id: expect.any(String),
        screenId: SCREEN,
        source: "playlist",
        campaignId: null,
        playlistId: PLAYLIST,
        scheduleRuleId: null,
        canvasId: null,
        mediaAssetId: IMG1,
        airedAt: "2026-12-26T12:03:30.000Z",
        durationSeconds: 10,
      },
    ]);
  });

  it("keeps a record stamped months behind, once the server gives the time", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));

    server.uptime = 10_000;
    await agent.aired({ ...report(ready(agent).contentKey), startedAt: "2026-09-01T00:00:00.000Z" });
    server.heartbeat = answeredAt("2026-12-26T12:00:00.000Z");
    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toMatchObject([{ airedAt: "2026-12-26T11:59:50.000Z" }]);
  });

  it("leaves the time of a record made before the program restarted", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await agent.aired(report(ready(agent).contentKey));

    // The monotonic clock starts again, so it says nothing about the old record.
    server.uptime = 0;
    server.heartbeat = answeredAt("2026-12-26T18:00:00.000Z");
    const again = start().agent;
    await again.load();
    await again.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toEqual([
      expect.objectContaining({ airedAt: "2026-12-26T11:59:50.000Z" }),
    ]);
    expect(server.batches[0][0]).not.toHaveProperty("clock");
  });

  it("attributes a late report to the content that played it", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)], { source: "campaign", campaign: { id: CAMPAIGN } }));
    await syncUntil(agent, local(IMG1));
    const late = report(ready(agent).contentKey);
    server.serve(canvasOf());
    await agent.syncOnce();
    await vi.waitFor(() => expect(ready(agent).content.kind).toBe("canvas"));

    await agent.aired(late);
    await agent.aired(report(ready(agent).contentKey, IMG2));
    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toMatchObject([
      { source: "campaign", campaignId: CAMPAIGN, mediaAssetId: IMG1, canvasId: null },
      { source: "canvas", canvasId: CANVAS, mediaAssetId: IMG2, playlistId: null },
    ]);
  });

  it("follows a new source for the same content without restarting it", async () => {
    const { agent, server, start } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const { contentKey } = ready(agent);

    server.serve(playing([image(IMG1)], { source: "campaign", campaign: { id: CAMPAIGN } }));
    await agent.syncOnce();
    await agent.heartbeatOnce();

    expect(ready(agent).contentKey).toBe(contentKey);
    expect(server.heartbeats).toMatchObject([{ nowPlaying: { campaignId: CAMPAIGN } }]);
    const card = start().store;
    await vi.waitFor(async () =>
      expect(await card.readJson("content.json")).toMatchObject({ source: "campaign" }),
    );
  });

  it("saves a source that changed while the content was being saved", async () => {
    const { agent, server, store } = await startPaired();
    const slow = gate();
    const writeJson = store.writeJson;
    const write = vi.spyOn(store, "writeJson").mockImplementationOnce(async (name, value) => {
      await slow.opened;
      return writeJson(name, value);
    });
    server.serve(playing([image(IMG1)]));
    await agent.syncOnce();
    await vi.waitFor(() => expect(write).toHaveBeenCalled());
    server.serve(playing([image(IMG1)], { source: "campaign", campaign: { id: CAMPAIGN } }));
    await agent.syncOnce();
    slow.open();

    await vi.waitFor(async () =>
      expect(await store.readJson("content.json")).toMatchObject({ source: "campaign" }),
    );
  });

  it("ignores a report the server would reject", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const good = report(ready(agent).contentKey);

    await agent.aired({ ...good, contentKey: "other" });
    await agent.aired({ ...good, mediaAssetId: "../x" });
    await agent.aired({ ...good, startedAt: "yesterday" });
    await agent.aired({ ...good, durationSeconds: Number.NaN });
    await agent.aired({ ...good, durationSeconds: -1 });
    await agent.aired({ ...good, durationSeconds: 90_000 });

    expect(await readdir(dir)).not.toContain("queue");
  });

  it("drops records only for a 400, 413 or 422", async () => {
    const { agent, server } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const queued = () => readdir(join(dir, "queue"));

    for (const [status, left] of [[404, 1], [500, 1], [400, 0], [413, 0], [422, 0]]) {
      await agent.aired(report(ready(agent).contentKey));
      server.events = async () => problem(status, "problem");
      const sent = server.batches.length;
      await vi.waitFor(async () => {
        await agent.heartbeatOnce();
        expect(server.batches.length).toBeGreaterThan(sent);
      });
      if (left === 0) await vi.waitFor(async () => expect(await queued()).toEqual([]));
      await quiet();
      expect((await queued()).length > 0).toBe(left === 1);
    }
  });

  it("keeps sending heartbeats during a slow flush and never starts a second one", async () => {
    const { agent, server, queue } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await agent.aired(report(ready(agent).contentKey));
    const flush = vi.spyOn(queue, "flush");
    const slow = gate();
    server.events = async () => {
      await slow.opened;
      return json(200, { accepted: 1 });
    };

    await agent.heartbeatOnce();
    await agent.heartbeatOnce();
    expect(server.heartbeats).toHaveLength(2);
    expect(flush).toHaveBeenCalledTimes(1);

    slow.open();
    await vi.waitFor(async () => {
      await agent.heartbeatOnce();
      expect(flush).toHaveBeenCalledTimes(2);
    });
  });

  it("logs a failed flush as a storage fault and stays online", async () => {
    const { agent, queue } = await startPaired();
    vi.spyOn(queue, "flush").mockRejectedValue(new Error("unreadable segment"));

    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    expect(ready(agent).online).toBe(true);
  });

  it("does not flush when the heartbeat fails", async () => {
    const { agent, server, queue } = await startPaired();
    const flush = vi.spyOn(queue, "flush");
    server.goOffline();

    await agent.heartbeatOnce();

    expect(flush).not.toHaveBeenCalled();
  });

  it("does nothing while unpaired", async () => {
    const { server, start } = setup();
    const { agent } = start();
    await agent.load();

    await agent.syncOnce();
    await agent.heartbeatOnce();
    await agent.aired(report("any"));

    expect(server.heartbeats).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("breaks", () => {
  const LOGO = "0f8fad5bd9cb469fa165";
  const OTHER_LOGO = "7c9e6679742540de944b";
  const ACME = "csponsor0000001";
  const BOLT = "csponsor0000002";

  const sponsorOf = (id: string, mediaId: string, sig = 1, video = false) => ({
    id,
    name: "Acme Coffee",
    video,
    logo: { mediaId, url: `http://files.test/${mediaId}?sig=${sig}` },
  });

  const hour = (at: string, temperature: number) => ({
    at,
    date: at.slice(0, 10),
    label: `${Number(at.slice(11, 13))}`,
    temperature,
    condition: "Mostly Cloudy",
    icon: "cloud" as const,
  });

  function plan(sponsors = [sponsorOf(ACME, LOGO)]): BreakPlan {
    return {
      everySeconds: 180,
      seconds: 15,
      card: {
        place: "Winter Haven",
        unit: "F",
        fetchedAt: "2026-12-26T11:50:00.000Z",
        hours: [
          hour("2026-12-26T12:00:00+00:00", 57),
          hour("2026-12-26T13:00:00+00:00", 58),
          hour("2026-12-26T14:00:00+00:00", 60),
          hour("2026-12-26T15:00:00+00:00", 61),
        ],
        days: [
          {
            date: "2026-12-26",
            label: "Sat",
            high: 62,
            low: 47,
            icon: "cloud",
            condition: "Mostly Cloudy",
          },
        ],
      },
      sponsors,
    };
  }

  const withBreaks = (breaks: unknown, items = [image(IMG1)]) => playing(items, { breaks });

  /** A sync answer as the server sends it, which says what time it is there. */
  const answered = (response: SyncResponse, time = "2026-12-26T12:05:00.000Z") => async () =>
    Response.json(response, { headers: { date: new Date(time).toUTCString() } });

  const breaksOf = (agent: Agent) => ready(agent).breaks;
  const sponsorIds = (agent: Agent) => breaksOf(agent)?.sponsors.map((s) => s.id);

  /** Paired, playing one picture, with breaks and the logo on the card. */
  async function onBreaks(breaks = plan()) {
    const parts = await startPaired();
    parts.server.sync = answered(withBreaks(breaks));
    await syncUntil(parts.agent, local(IMG1));
    await vi.waitFor(() =>
      expect(sponsorIds(parts.agent)).toEqual(breaks.sponsors.map((s) => s.id)),
    );
    return parts;
  }

  it("gives the page the days, and each banner from the card", async () => {
    const { agent } = await onBreaks();

    expect(breaksOf(agent)).toEqual({
      everySeconds: 180,
      seconds: 15,
      weather: {
        unit: "F",
        days: [{ label: "Sat", high: 62, low: 47, icon: "cloud", condition: "Mostly Cloudy" }],
      },
      trivia: [],
      spot: false,
      sponsors: [{ id: ACME, logoUrl: `/media/${LOGO}`, video: false }],
      ads: [],
    });
  });

  it("never changes the contentKey", async () => {
    const { agent, server } = await startPaired();
    server.sync = answered(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const { contentKey } = ready(agent);

    for (const breaks of [plan(), plan([]), null]) {
      server.sync = answered(withBreaks(breaks));
      await agent.syncOnce();
      expect(ready(agent).contentKey).toBe(contentKey);
    }
  });

  it("tells the page which banner is a video", async () => {
    const { agent } = await onBreaks(plan([sponsorOf(ACME, LOGO, 1, true)]));

    expect(breaksOf(agent)?.sponsors).toEqual([
      { id: ACME, logoUrl: `/media/${LOGO}`, video: true },
    ]);
  });

  it("follows the server's time, carried forward on the monotonic clock", async () => {
    const { agent, server } = await startPaired();
    const breaks = plan();
    breaks.card.fetchedAt = "2026-12-26T23:30:00.000Z";
    breaks.card.hours = [
      hour("2026-12-26T23:00:00+00:00", 57),
      hour("2026-12-27T00:00:00+00:00", 58),
    ];
    breaks.card.days.push({ ...breaks.card.days[0], date: "2026-12-27", label: "Sun" });
    const labels = () => breaksOf(agent)?.weather?.days.map((day) => day.label);
    // The Pi's own clock says noon.
    server.sync = answered(withBreaks(breaks), "2026-12-26T23:45:00.000Z");
    await syncUntil(agent, local(IMG1));
    expect(labels()).toEqual(["Sat", "Sun"]);

    server.uptime = 30 * 60_000;
    expect(labels()).toEqual(["Sun"]);
  });

  it("has no breaks once the weather is over 3 hours old and the server is gone", async () => {
    const { agent, server } = await onBreaks();
    server.goOffline();
    await agent.syncOnce();

    // Fetched at 11:50, and the server said 12:05 at uptime 0.
    server.uptime = 165 * 60_000;
    expect(breaksOf(agent)).not.toBeNull();
    server.uptime += 1000;
    expect(breaksOf(agent)).toBeNull();
    expect(urls(agent.state())).toEqual(local(IMG1));
  });

  it("has no breaks after a restart until a sync succeeds", async () => {
    const { server, start, store } = await onBreaks();
    await vi.waitFor(async () => expect(await store.readJson("content.json")).not.toBeNull());
    await quiet();

    const restarted = start().agent;
    await restarted.load();
    expect(breaksOf(restarted)).toBeNull();

    server.sync = async () => {
      throw new TypeError("fetch failed");
    };
    server.heartbeat = async () =>
      Response.json({ ok: true }, { headers: { date: "Sat, 26 Dec 2026 12:05:00 GMT" } });
    await restarted.syncOnce();
    await restarted.heartbeatOnce();
    expect(breaksOf(restarted)).toBeNull();

    server.sync = answered(withBreaks(plan()));
    await restarted.syncOnce();
    await vi.waitFor(() => expect(sponsorIds(restarted)).toEqual([ACME]));
  });

  it("shows a sponsor only once its logo is on the card", async () => {
    const { agent, server } = await startPaired();
    const download = gate();
    server.file = async (url) => {
      if (url.pathname.includes(LOGO)) await download.opened;
      return file();
    };
    server.sync = answered(withBreaks(plan()));
    await agent.syncOnce();
    await quiet();
    expect(sponsorIds(agent)).toEqual([]);

    download.open();
    await vi.waitFor(() => expect(sponsorIds(agent)).toEqual([ACME]));
  });

  it("leaves out a sponsor whose logo is refused, and asks again on the next sync", async () => {
    const { agent, server } = await startPaired();
    server.file = async (url) =>
      url.pathname.includes(LOGO) ? new Response("<Error/>", { status: 403 }) : file();
    server.sync = answered(
      withBreaks(plan([sponsorOf(ACME, LOGO), sponsorOf(BOLT, OTHER_LOGO)])),
    );
    await syncUntil(agent, local(IMG1));
    await vi.waitFor(() => expect(sponsorIds(agent)).toEqual([BOLT]));

    server.file = async () => file();
    await vi.waitFor(async () => {
      await agent.syncOnce();
      expect(sponsorIds(agent)).toEqual([ACME, BOLT]);
    });
  });

  it("keeps a logo on the card while its sponsor is in the plan", async () => {
    const { agent, server } = await onBreaks();

    server.sync = answered(withBreaks(plan(), [image(IMG2)]));
    await syncUntil(agent, local(IMG2));
    await vi.waitFor(async () => expect(await mediaFiles()).not.toContain(IMG1));
    expect(await mediaFiles()).toContain(LOGO);
    expect(sponsorIds(agent)).toEqual([ACME]);

    server.sync = answered(withBreaks(plan([]), [image(IMG2)]));
    await agent.syncOnce();
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([IMG2, `${IMG2}.json`]));
  });

  it("does not list a sponsor that comes back until its logo is downloaded again", async () => {
    const { agent, server } = await onBreaks();
    server.sync = answered(withBreaks(plan([])));
    await agent.syncOnce();
    await vi.waitFor(async () => expect(await mediaFiles()).not.toContain(LOGO));

    const download = gate();
    server.file = async () => {
      await download.opened;
      return file();
    };
    server.sync = answered(withBreaks(plan()));
    await agent.syncOnce();
    expect(sponsorIds(agent)).toEqual([]);

    download.open();
    await vi.waitFor(() => expect(sponsorIds(agent)).toEqual([ACME]));
  });

  const broken: [string, unknown][] = [
    ["missing", undefined],
    ["a word", "yes"],
    ["empty", {}],
    ["with no time between breaks", { ...plan(), everySeconds: 0 }],
    ["with no end to a break", { ...plan(), seconds: 1e9 }],
    ["with no card", { ...plan(), card: null }],
    ["with an unreadable fetch time", { ...plan(), card: { ...plan().card, fetchedAt: "soon" } }],
    ["with an hour that is nothing", { ...plan(), card: { ...plan().card, hours: [null] } }],
    ["with a day that is nothing", { ...plan(), card: { ...plan().card, days: [null] } }],
    ["with sponsors that are no list", { ...plan(), sponsors: {} }],
    ["with a logo id that is a path", plan([sponsorOf(ACME, "../x")])],
    ["with a sponsor id the server would reject", plan([sponsorOf("nine", LOGO)])],
  ];
  it.each(broken)("takes the content and no breaks when they are %s", async (_, breaks) => {
    const { agent, server } = await startPaired();
    server.sync = answered(withBreaks(breaks));
    await syncUntil(agent, local(IMG1));
    await quiet();

    expect(breaksOf(agent)).toBeNull();
    expect(ready(agent).online).toBe(true);
    expect(server.files).toEqual([`${IMG1}?sig=1`]);
  });

  it("has no breaks on a canvas", async () => {
    const { agent, server } = await startPaired();
    server.sync = answered({ ...canvasOf(), breaks: plan() });
    await agent.syncOnce();
    await vi.waitFor(() => expect(ready(agent).content.kind).toBe("canvas"));
    expect(breaksOf(agent)).toBeNull();

  });

  it("keeps the breaks for a screen with nothing to play", async () => {
    const { agent, server } = await startPaired();
    server.sync = answered({ ...nothing, breaks: plan() });

    await agent.syncOnce();

    await vi.waitFor(() => expect(sponsorIds(agent)).toEqual([ACME]));
    expect(ready(agent).content.kind).toBe("idle");
    expect(breaksOf(agent)).toMatchObject({ weather: { days: [{ label: "Sat" }] } });
  });

  const aired = (sponsorId: string, contentKey: string) => ({
    contentKey,
    mediaAssetId: null,
    sponsorId,
    startedAt: "2026-12-26T11:55:00.000Z",
    durationSeconds: 15,
  });

  it("queues a break shown with a sponsor, timed by the server's clock", async () => {
    const { agent, server } = await onBreaks();

    // Fifteen seconds on screen, over at 20 s, sent at 100 s when the server says 12:05.
    server.uptime = 20_000;
    await agent.aired(aired(ACME, ready(agent).contentKey));
    server.uptime = 100_000;
    server.heartbeat = async () =>
      Response.json({ ok: true }, { headers: { date: "Sat, 26 Dec 2026 12:05:00 GMT" } });
    await agent.heartbeatOnce();

    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        screenId: SCREEN,
        source: "break",
        sponsorId: ACME,
        airedAt: "2026-12-26T12:03:25.000Z",
        durationSeconds: 15,
      },
    ]);
    expect(playbackBatchSchema.safeParse({ events: server.batches[0] }).success).toBe(true);
  });

  it("takes a sponsor of the current or last plan, and no other", async () => {
    const { agent, server, queue } = await onBreaks();
    const { contentKey } = ready(agent);
    const add = vi.spyOn(queue, "add");

    // Switched off while the card was up, and still off a sync later.
    server.sync = answered(withBreaks(null));
    await agent.syncOnce();
    await agent.syncOnce();
    await agent.aired(aired(ACME, contentKey));
    expect(add).toHaveBeenCalledTimes(1);

    server.sync = answered(withBreaks(plan([sponsorOf(BOLT, OTHER_LOGO)])));
    await agent.syncOnce();
    await agent.aired(aired(ACME, contentKey));
    await agent.aired(aired(BOLT, contentKey));
    expect(add).toHaveBeenCalledTimes(3);

    await agent.aired(aired("csponsor0000009", contentKey));
    await agent.aired({ ...aired(BOLT, contentKey), startedAt: "yesterday" });
    await agent.aired({ ...aired(BOLT, contentKey), durationSeconds: -1 });
    await agent.syncOnce();
    await agent.aired(aired(ACME, contentKey));
    expect(add).toHaveBeenCalledTimes(3);
  });

  describe("trivia", () => {
    const Q1 = "cquestion0000001";
    const asked = { id: Q1, question: "Which?", answers: ["a", "b", "c", "d"], correct: 2 };
    const trivia = (over: Partial<TriviaPlan> = {}): TriviaPlan => ({
      everySeconds: 180,
      seconds: 15,
      timeZone: "UTC",
      questions: [asked],
      spot: false,
      sponsors: [{ ...sponsorOf(ACME, LOGO), lastDay: "2026-12-26" }],
      ...over,
    });
    const withTrivia = (plan_: unknown, breaks: unknown = null) =>
      playing([image(IMG1)], { breaks, trivia: plan_ });

    /** Paired, playing one picture, with questions and a banner on the card. */
    async function onTrivia(plan_ = trivia(), breaks: unknown = null) {
      const parts = await startPaired();
      parts.server.sync = answered(withTrivia(plan_, breaks));
      await syncUntil(parts.agent, local(IMG1));
      await vi.waitFor(() => expect(sponsorIds(parts.agent)).toEqual([ACME]));
      return parts;
    }

    it("passes on that puzzles take turns, also with no questions", async () => {
      const { agent } = await onTrivia(trivia({ questions: [], spot: true }));

      expect(breaksOf(agent)).toMatchObject({
        spot: true,
        trivia: [],
        everySeconds: 180,
        sponsors: [{ id: ACME }],
      });
    });

    it("has no puzzles from a server that says nothing of them", async () => {
      // JSON leaves out what is undefined, as an older server would.
      const { agent } = await onTrivia(trivia({ spot: undefined }));

      expect(breaksOf(agent)).toMatchObject({ spot: false });
    });

    it("gives the page the questions beside the weather", async () => {
      const { agent } = await onTrivia(trivia(), plan());

      expect(breaksOf(agent)).toMatchObject({
        weather: { days: [{ label: "Sat" }] },
        trivia: [asked],
        sponsors: [{ id: ACME }],
      });
    });

    it("has breaks of trivia alone on a screen with no weather", async () => {
      const { agent } = await onTrivia();

      expect(breaksOf(agent)).toEqual({
        everySeconds: 180,
        seconds: 15,
        weather: null,
        trivia: [asked],
        spot: false,
        sponsors: [{ id: ACME, logoUrl: `/media/${LOGO}`, video: false }],
        ads: [],
      });
    });

    it("goes on asking offline, and drops a sponsor after its last day", async () => {
      const { agent, server } = await onTrivia(trivia(), plan());
      server.goOffline();
      await agent.syncOnce();

      // The server said 12:05 on the last day at uptime 0.
      server.uptime = 5 * 3_600_000;
      expect(breaksOf(agent)).toMatchObject({ weather: null, trivia: [asked], sponsors: [{ id: ACME }] });
      server.uptime = 72 * 3_600_000;
      expect(breaksOf(agent)).toMatchObject({ trivia: [asked], sponsors: [] });
    });

    it("records a sponsor shown on a question", async () => {
      const { agent, server } = await onTrivia();

      await agent.aired({
        contentKey: ready(agent).contentKey,
        mediaAssetId: null,
        sponsorId: ACME,
        startedAt: "2026-12-26T12:06:00.000Z",
        durationSeconds: 15,
      });
      await agent.heartbeatOnce();

      await vi.waitFor(() =>
        expect(server.batches.flat()).toMatchObject([{ source: "break", sponsorId: ACME }]),
      );
    });

    it.each([
      ["with three answers", trivia({ questions: [{ ...asked, answers: ["a", "b", "c"] }] })],
      ["with no such right answer", trivia({ questions: [{ ...asked, correct: 4 }] })],
      ["with an unknown time zone", trivia({ timeZone: "Mars/Olympus" })],
      ["with a sponsor with no last day", trivia({ sponsors: [sponsorOf(ACME, LOGO) as never] })],
      ["that is nonsense", "trivia"],
    ])("keeps the content, and asks nothing, for a plan %s", async (_, bad) => {
      const { agent, server } = await startPaired();
      server.sync = answered(withTrivia(bad));

      await syncUntil(agent, local(IMG1));

      expect(breaksOf(agent)).toBeNull();
    });

    it("asks nothing after a restart until a sync succeeds", async () => {
      const { start, store } = await onTrivia();
      await vi.waitFor(async () => expect(await store.readJson("content.json")).not.toBeNull());
      await quiet();

      const restarted = start().agent;
      await restarted.load();

      expect(breaksOf(restarted)).toBeNull();
    });
  });

  describe("network campaigns", () => {
    const AD = "ccampaignad00001";
    const AD_FILE = "1b4e28ba2fa1419ca5f7";

    const network = (over: Partial<NetworkAd> = {}, timeZone = "UTC"): NetworkPlan => ({
      timeZone,
      everySeconds: 180,
      seconds: 15,
      ads: [
        {
          id: AD,
          kind: "IMAGE",
          lastDay: "2026-12-26",
          everySeconds: 600,
          media: { mediaId: AD_FILE, url: `http://files.test/${AD_FILE}?sig=1` },
          ...over,
        },
      ],
    });
    const withNetwork = (plan_: unknown, breaks: unknown = null) =>
      playing([image(IMG1)], { breaks, network: plan_ });
    const adIds = (agent: Agent) => breaksOf(agent)?.ads.map((ad) => ad.id);

    /** Paired, playing one picture, with an ad and its file on the card. */
    async function onAds(plan_ = network(), breaks: unknown = null) {
      const parts = await startPaired();
      parts.server.sync = answered(withNetwork(plan_, breaks));
      await syncUntil(parts.agent, local(IMG1));
      await vi.waitFor(() => expect(adIds(parts.agent)).toEqual([AD]));
      return parts;
    }

    it("gives the page the ad from the card, beside the weather", async () => {
      const { agent } = await onAds(network(), plan([]));

      expect(breaksOf(agent)).toMatchObject({
        everySeconds: 180,
        seconds: 15,
        weather: { days: [{ label: "Sat" }] },
        ads: [{ id: AD, kind: "IMAGE", url: `/media/${AD_FILE}`, everySeconds: 600 }],
      });
    });

    it("has breaks of ads alone on a screen with no weather", async () => {
      const { agent } = await onAds();

      expect(breaksOf(agent)).toEqual({
        everySeconds: 180,
        seconds: 15,
        weather: null,
        trivia: [],
        spot: false,
        sponsors: [],
        ads: [{ id: AD, kind: "IMAGE", url: `/media/${AD_FILE}`, everySeconds: 600 }],
      });
    });

    it("drops an ad after its last day, also offline", async () => {
      const { agent, server } = await onAds();
      server.goOffline();
      await agent.syncOnce();

      // The server said 12:05 on the last day at uptime 0.
      server.uptime = 11 * 3_600_000 + 54 * 60_000;
      expect(adIds(agent)).toEqual([AD]);
      server.uptime += 60_000;
      expect(breaksOf(agent)).toBeNull();
    });

    it("counts the last day where the screen is", async () => {
      const { agent, server } = await startPaired();
      // 11 PM on the 25th in Chicago.
      const plan_ = network({ lastDay: "2026-12-25" }, "America/Chicago");
      server.sync = answered(withNetwork(plan_), "2026-12-26T05:00:00.000Z");
      await syncUntil(agent, local(IMG1));
      await vi.waitFor(() => expect(adIds(agent)).toEqual([AD]));

      server.uptime = 3_600_000;
      expect(breaksOf(agent)).toBeNull();
    });

    it("keeps the ad's file while it is in the plan, and deletes it after", async () => {
      const { agent, server } = await onAds();
      await agent.syncOnce();
      await quiet();
      expect(await mediaFiles()).toContain(AD_FILE);

      server.sync = answered(withNetwork(null));
      await vi.waitFor(async () => {
        await agent.syncOnce();
        expect(await mediaFiles()).not.toContain(AD_FILE);
      });
      expect(breaksOf(agent)).toBeNull();
    });

    it("shows no ads after a restart until a sync succeeds", async () => {
      const { start, store } = await onAds();
      await vi.waitFor(async () => expect(await store.readJson("content.json")).not.toBeNull());
      await quiet();

      const restarted = start().agent;
      await restarted.load();

      expect(breaksOf(restarted)).toBeNull();
    });

    it.each([
      ["with no time between breaks", { ...network(), everySeconds: 0 }],
      ["with no time between an ad's showings", network({ everySeconds: 0 })],
      ["with an ad that has no time of its own", network({ everySeconds: undefined })],
      ["with a zone that is not one", { ...network(), timeZone: "Houston" }],
      ["with a last day that is no date", network({ lastDay: "soon" })],
      ["with a file id that is a path", network({ media: { mediaId: "../x", url: "http://f/x" } })],
      ["with a campaign id the server would reject", network({ id: "nine" })],
      ["with a kind it cannot play", network({ kind: "WEB" as never })],
    ])("takes the content and no ads when they are %s", async (_, plan_) => {
      const { agent, server } = await startPaired();
      server.sync = answered(withNetwork(plan_));
      await syncUntil(agent, local(IMG1));
      await quiet();

      expect(breaksOf(agent)).toBeNull();
    });

    it("queues a showing, and takes a campaign it has been sent, and no other", async () => {
      const { agent, server, queue } = await onAds();
      const { contentKey } = ready(agent);
      const add = vi.spyOn(queue, "add");
      const showing = (adId: string) => ({
        contentKey,
        mediaAssetId: null,
        adId,
        startedAt: "2026-12-26T11:55:00.000Z",
        durationSeconds: 15,
      });

      // Switched off while it was on screen, with two check-ins before it ended.
      server.sync = answered(withNetwork(null));
      await agent.syncOnce();
      server.sync = answered(withNetwork(network({ id: "ccampaignad00002" })));
      await agent.syncOnce();
      server.sync = answered(withNetwork(null));
      await agent.syncOnce();
      await agent.aired(showing(AD));
      await agent.aired(showing("ccampaignad00009"));

      expect(add).toHaveBeenCalledTimes(1);
      const record = add.mock.calls[0][0];
      expect(record).toMatchObject({ source: "network", adId: AD, screenId: SCREEN });
      expect(playbackBatchSchema.safeParse({ events: [record] }).success).toBe(true);
    });
  });
});

describe("a screen given by LyneSign", () => {
  const given = (deviceToken: string, screenId = SCREEN) => ({
    deviceToken,
    screenId,
    pollIntervalSeconds: 45,
  });

  it("says which screen and token it holds, from the live session only", async () => {
    const { agent, server } = await startPaired();
    expect(agent.screen()).toEqual({ screenId: SCREEN, token: TOKEN });

    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();

    expect(agent.screen()).toBeNull();
    expect(agent.serverUrl()).toBe(SERVER);
  });

  it("is ready once adopted, and still is after a restart", async () => {
    const { start } = setup();
    const { agent } = start();
    await agent.load();

    await agent.adopt(SERVER, given(TOKEN));

    expect(ready(agent).content).toEqual({ kind: "idle" });
    expect(agent.pollSeconds()).toBe(45);
    const restarted = start().agent;
    await restarted.load();
    expect(restarted.screen()).toEqual({ screenId: SCREEN, token: TOKEN });
  });

  it("drops the pairing once, and does nothing without one", async () => {
    const { agent, server, store } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    const remove = vi.spyOn(store, "remove");

    await agent.drop();
    await agent.drop();

    expect(agent.state()).toEqual({ status: "unpaired", serverUrl: SERVER });
    expect(remove.mock.calls).toEqual([["device.json"], ["content.json"]]);
    await vi.waitFor(async () => expect(await mediaFiles()).toEqual([]));
  });

  it("keeps the content when the old token is refused while the new one is saved", async () => {
    const { agent, server, store } = await startPaired();
    server.serve(playing([image(IMG1)]));
    await syncUntil(agent, local(IMG1));
    await quiet();
    const slow = gate();
    const write = store.writeJson;
    vi.spyOn(store, "writeJson").mockImplementation(async (name, value) => {
      await slow.opened;
      return write(name, value);
    });

    const adopting = agent.adopt(SERVER, given("new-token"));
    await quiet();
    // The server has already replaced the token it is asked with.
    server.sync = async () => problem(401, "unauthorized");
    await agent.syncOnce();
    slow.open();
    await adopting;

    expect(urls(agent.state())).toEqual(local(IMG1));
    expect(agent.screen()).toEqual({ screenId: SCREEN, token: "new-token" });
    expect(await mediaFiles()).toEqual([IMG1, `${IMG1}.json`]);
  });

  it("does not pair while it is adopting", async () => {
    const { server, start } = setup();
    const { agent } = start();
    await agent.load();
    server.pair = vi.fn(server.pair);

    const adopting = agent.adopt(SERVER, given(TOKEN));

    expect(await agent.pair(SERVER, "CODE")).toEqual({ error: "This player is already paired." });
    await adopting;
    expect(server.pair).not.toHaveBeenCalled();
  });
});
