import { mkdir, mkdtemp, readdir, rm, writeFile, type FileHandle } from "node:fs/promises";
import { request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ManifestItem } from "../../src/lib/player/manifest";
import type { PlayerState, SyncResponse } from "../shared/protocol";
import { createAgent } from "./agent";
import { createFleet } from "./fleet";
import { createLocalServer } from "./local-server";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createStore } from "./store";
import { createWifi } from "./wifi";

/** Every file handle the program opens, to see that each one is closed again. */
const handles = vi.hoisted(() => [] as FileHandle[]);

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      handles.push(handle);
      return handle;
    },
  };
});

const SERVER = "http://server.test";
const TOKEN = "secret-device-token";
const IMG1 = "cimage000000001";
const PICTURE = "0123456789";

let dir: string;
let logged: ReturnType<typeof vi.spyOn>;
const servers: Server[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-local-"));
  await mkdir(join(dir, "page", "assets"), { recursive: true });
  await writeFile(join(dir, "page", "index.html"), "<!doctype html><title>Player</title>");
  await writeFile(join(dir, "page", "assets", "app.js"), "export {};");
  await writeFile(join(dir, "page", "assets", "sky.jpg"), "sky");
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  handles.length = 0;
});

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  await quiet(); // background work must not outlive its directory
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Lets everything already under way that does not wait on a gate finish. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

const item: ManifestItem = {
  id: "item1",
  mediaAssetId: IMG1,
  kind: "IMAGE",
  url: `http://files.test/${IMG1}?sig=1`,
  durationSeconds: 10,
  mimeType: "image/png",
  width: 1920,
  height: 1080,
};

const playlist: SyncResponse = {
  screenId: "cscreen00000001",
  pollIntervalSeconds: 30,
  source: "playlist",
  campaign: null,
  schedule: null,
  playlist: { id: "cplaylist000001", items: [item] },
  canvas: null,
};

type Options = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  setHost?: boolean;
};

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };

/** A listening local server in front of a real agent and a fake LyneSign server. */
async function setup() {
  const server = {
    picture: PICTURE,
    paired: true,
    syncs: 0,
    heartbeats: 0,
    enrolments: [] as unknown[],
    checkIns: 0,
    /** The monotonic clock, in milliseconds. */
    uptime: 0,
    /** Whether the helper manages to join a network. */
    joins: true,
    networks: "70:Shop",
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    // The same server, whether it is asked over http or https.
    if (url.hostname !== new URL(SERVER).hostname) {
      return new Response(server.picture, {
        headers: {
          "content-type": "image/png",
          "content-length": String(server.picture.length),
        },
      });
    }
    if (url.pathname === "/api/player/pair") {
      return server.paired
        ? Response.json({
            deviceToken: TOKEN,
            screenId: playlist.screenId,
            pollIntervalSeconds: 20,
          })
        : Response.json({ type: "not_found" }, { status: 404 });
    }
    if (url.pathname === "/api/player/enroll") {
      server.enrolments.push(JSON.parse(String(init!.body)));
      return Response.json({ deviceKey: "secret-device-key" });
    }
    if (url.pathname === "/api/player/checkin") {
      server.checkIns += 1;
      return Response.json({
        ok: true,
        screen: { kind: "none" },
        timeZone: null,
        command: null,
        release: null,
      });
    }
    if (url.pathname === "/api/player/heartbeat") {
      server.heartbeats += 1;
      return Response.json({ ok: true });
    }
    server.syncs += 1;
    return Response.json(playlist);
  };

  const store = createStore(dir);
  const queue = createQueue(join(dir, "queue"));
  const media = createMediaCache(join(dir, "media"), {
    fetch,
    freeBytes: async () => 10 ** 12,
    reserveBytes: 0,
  });
  const agent = createAgent({
    store,
    queue,
    media,
    fetch,
    now: () => new Date(),
    uptime: () => server.uptime,
  });
  await agent.load();
  // The helper is answered for here: it takes the request and says how it went.
  const wifi = createWifi({
    dataDir: dir,
    helperDir: join(dir, "helper"),
    run: async () => server.networks,
    interfaces: () => ({}),
    sleep: async () => {
      for (const name of await readdir(join(dir, "requests"))) {
        await rm(join(dir, "requests", name));
        await createStore(join(dir, "helper")).writeJson("result.json", {
          id: name.replace(/\.json$/, ""),
          ok: server.joins,
        });
      }
    },
  });
  const fleet = createFleet({
    connected: wifi.connected,
    agent,
    store,
    dataDir: dir,
    helperDir: join(dir, "helper"),
    display: async () => null,
    fetch,
    serial: "10000000abcdef01",
    builtInUrl: "",
    report: async () => ({
      serial: "10000000abcdef01",
      model: "Raspberry Pi 4",
      osVersion: "Debian 12",
      playerVersion: "dev",
      uptimeSeconds: 1,
      temperatureC: null,
      throttled: null,
      freeBytes: null,
      network: { type: "none", ip: null },
      tv: null,
    }),
    timeZone: async () => null,
    exit: () => {},
  });
  await fleet.load();

  const local = createLocalServer(agent, media, join(dir, "page"), fleet, wifi);
  servers.push(local);
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  const { port } = local.address() as AddressInfo;

  /** A raw request, so that the path and the Host header arrive as written. */
  function send(path: string, opts: Options = {}): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const { method = "GET", headers, body, setHost } = opts;
      const req = httpRequest(
        { host: "127.0.0.1", port, path, method, headers, setHost, agent: false },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () =>
            resolve({
              status: res.statusCode!,
              headers: res.headers,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  }

  const post = (path: string, body: unknown) =>
    send(path, {
      method: "POST",
      headers: { "x-lynesign-player": "1", "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  const state = async () => JSON.parse((await send("/state")).body) as PlayerState;
  const pair = () => post("/pair", { serverUrl: SERVER, pairingCode: "CODE" });

  return { server, store, queue, media, agent, fleet, port, send, post, state, pair };
}

/** Paired, with the picture downloaded and on screen. */
async function playing(picture = PICTURE) {
  const parts = await setup();
  parts.server.picture = picture;
  expect((await parts.pair()).status).toBe(200);
  await vi.waitFor(async () =>
    expect(JSON.stringify(await parts.state())).toContain(`/media/${IMG1}`),
  );
  await quiet();
  return parts;
}

const allClosed = () =>
  vi.waitFor(() => expect(handles.filter((handle) => handle.fd !== -1)).toEqual([]));

describe("media", () => {
  it("serves a byte range with 206 and the stored content type", async () => {
    const { send } = await playing();

    const answer = await send(`/media/${IMG1}`, { headers: { range: "bytes=2-5" } });

    expect(answer.status).toBe(206);
    expect(answer.body).toBe("2345");
    expect(answer.headers).toMatchObject({
      "content-type": "image/png",
      "content-length": "4",
      "content-range": "bytes 2-5/10",
      "accept-ranges": "bytes",
    });
    await allClosed();
  });

  it("serves open, suffix, oversized and absent ranges", async () => {
    const { send } = await playing();
    const get = (range?: string) =>
      send(`/media/${IMG1}`, { headers: range === undefined ? {} : { range } });

    expect(await get("bytes=7-")).toMatchObject({ status: 206, body: "789" });
    expect(await get("bytes=-3")).toMatchObject({ status: 206, body: "789" });
    expect(await get("bytes=-100")).toMatchObject({ status: 206, body: PICTURE });
    expect(await get("bytes=8-100")).toMatchObject({ status: 206, body: "89" });
    for (const whole of [undefined, "bytes=5-2", "bytes=0-1,4-5", "items=0-1", "bytes=-"]) {
      expect(await get(whole)).toMatchObject({ status: 200, body: PICTURE });
    }
    for (const range of ["bytes=10-", "bytes=-0"]) {
      const answer = await get(range);
      expect(answer.status).toBe(416);
      expect(answer.headers["content-range"]).toBe("bytes */10");
    }
  });

  it("answers 404 for unknown media and for path traversal", async () => {
    const { send } = await playing();

    for (const path of [
      "/media/cimage000000009",
      "/media/",
      "/media/../device.json",
      "/media/..%2Fdevice.json",
      "/media/..%5Cdevice.json",
      "/media/%00",
      "/../device.json",
      "/..%2Fdevice.json",
      "/..%5Cdevice.json",
      "/assets/..%2F..%2Fdevice.json",
      "/%zz",
      "/%00",
      "/device.json",
    ]) {
      expect({ path, status: (await send(path)).status }).toEqual({ path, status: 404 });
    }
  });

  it("answers 404 when the file is deleted after it was looked up", async () => {
    const { send, media } = await playing();
    vi.spyOn(media, "open").mockResolvedValue({
      path: join(dir, "media", "gone"),
      size: 10,
      contentType: "image/png",
    });

    expect((await send(`/media/${IMG1}`)).status).toBe(404);
  });

  it("closes the file when the client disconnects during a response", async () => {
    const { port, state } = await playing("x".repeat(8 * 1024 * 1024));

    for (const headers of [{}, { range: "bytes=1000-" }, {}]) {
      await new Promise<void>((resolve) => {
        const req = httpRequest(
          { host: "127.0.0.1", port, path: `/media/${IMG1}`, headers, agent: false },
          (res) => {
            res.once("data", () => req.destroy());
            res.on("error", () => {});
          },
        );
        req.on("error", () => {});
        req.on("close", () => resolve());
        req.end();
      });
    }

    await allClosed();
    expect((await state()).status).toBe("ready");
    expect(logged).not.toHaveBeenCalled();
  });

  it("closes the file when the client is gone before the response starts", async () => {
    const { port, media, state } = await playing();
    const slow = gate();
    const open = media.open;
    const lookup = vi.spyOn(media, "open").mockImplementation(async (id) => {
      await slow.opened;
      return open(id);
    });
    const req = httpRequest({ host: "127.0.0.1", port, path: `/media/${IMG1}`, agent: false });
    req.on("error", () => {});
    req.end();
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());

    req.destroy();
    await quiet();
    slow.open();
    await quiet();

    await allClosed();
    expect((await state()).status).toBe("ready");
  });
});

describe("page", () => {
  it("serves the page files with their content types", async () => {
    const { send } = await setup();

    const page = await send("/?kiosk=1");
    expect(page).toMatchObject({ status: 200, body: "<!doctype html><title>Player</title>" });
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    const script = await send("/assets/app.js");
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    // The weather card's sky.
    const picture = await send("/assets/sky.jpg");
    expect(picture.headers["content-type"]).toBe("image/jpeg");
    expect(await send("/", { method: "HEAD" })).toMatchObject({ status: 200, body: "" });
    expect((await send("/assets")).status).toBe(404);
    expect((await send("/missing.js")).status).toBe(404);
    expect((await send("/", { method: "DELETE" })).status).toBe(404);
    await allClosed();
  });
});

describe("protection", () => {
  it("refuses a request whose Host is not localhost or 127.0.0.1", async () => {
    const { send, port } = await setup();

    for (const host of ["evil.example", `evil.example:${port}`, "localhost.evil.example"]) {
      for (const path of ["/", "/state", `/media/${IMG1}`]) {
        expect((await send(path, { headers: { host } })).status).toBe(403);
      }
    }
    // With no Host at all, newer versions of Node refuse before the player does.
    expect([400, 403]).toContain((await send("/state", { setHost: false })).status);
    for (const host of ["localhost", `localhost:${port}`, "LocalHost:80", `127.0.0.1:${port}`]) {
      expect((await send("/state", { headers: { host } })).status).toBe(200);
    }
  });

  it("refuses a POST without the x-lynesign-player header", async () => {
    const { send, state } = await setup();
    const body = JSON.stringify({ serverUrl: SERVER, pairingCode: "CODE" });

    for (const path of ["/pair", "/wifi", "/aired", "/other"]) {
      expect((await send(path, { method: "POST", body })).status).toBe(403);
    }
    expect((await state()).status).toBe("unpaired");
  });

  it("sends no CORS headers", async () => {
    const { send } = await setup();

    for (const method of ["GET", "OPTIONS"]) {
      const { headers } = await send("/state", {
        method,
        headers: { origin: "http://evil.example" },
      });
      expect(Object.keys(headers).join()).not.toContain("access-control");
    }
  });
});

describe("pairing", () => {
  it("sends a heartbeat at once after pairing", async () => {
    const { server, pair } = await setup();

    await pair();

    await vi.waitFor(() => expect(server.heartbeats).toBe(1));
  });

  it("pairs and checks in at once", async () => {
    const { server, pair, state } = await setup();

    const answer = await pair();

    expect(answer).toMatchObject({ status: 200 });
    expect(JSON.parse(answer.body)).toEqual({ ok: true });
    await vi.waitFor(() => expect(server.syncs).toBe(1));
    expect((await state()).status).toBe("ready");
  });

  it("answers 400 with a message for a wrong code and for a bad request", async () => {
    const { server, pair, post } = await setup();
    server.paired = false;

    const wrong = await pair();
    expect(wrong.status).toBe(400);
    expect(JSON.parse(wrong.body)).toEqual({ error: "That pairing code was not recognized." });
    for (const body of ["", "{", "null", "[]", { serverUrl: SERVER }, "x".repeat(100_000)]) {
      const answer = await post("/pair", body);
      expect(answer.status).toBe(400);
      expect(JSON.parse(answer.body)).toEqual({ error: expect.stringMatching(/\.$/) });
    }
    expect(server.syncs).toBe(0);
  });

  it("refuses pairing when already paired", async () => {
    const { pair } = await setup();
    await pair();

    const again = await pair();

    expect(again.status).toBe(409);
    expect(JSON.parse(again.body)).toEqual({ error: "This player is already paired." });
  });

  it("answers 500 and keeps running when the card refuses to save the pairing", async () => {
    const { store, pair, state } = await setup();
    vi.spyOn(store, "writeJson").mockRejectedValueOnce(new Error("read only"));

    const failed = await pair();

    expect(failed.status).toBe(500);
    expect(JSON.parse(failed.body)).toEqual({
      error: "The pairing could not be saved on this player. Create a new pairing code.",
    });
    expect((await state()).status).toBe("unpaired");
    expect(logged).toHaveBeenCalled();
    expect((await pair()).status).toBe(200);
  });
});

describe("Wi-Fi", () => {
  it("lists the networks", async () => {
    const { send } = await setup();

    const answer = await send("/networks");

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ networks: [{ ssid: "Shop", signal: 70 }] });
  });

  it("answers once the network is joined, and checks in at once", async () => {
    const { server, pair, post } = await setup();
    await pair();
    await vi.waitFor(() => expect(server.heartbeats).toBe(1));
    await quiet();

    const answer = await post("/wifi", { ssid: "Shop", password: "password1" });

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ ok: true });
    await vi.waitFor(() => expect(server.heartbeats).toBe(2));
  });

  it("answers 400 with a message for a wrong password and for a bad request", async () => {
    const { server, post } = await setup();
    server.joins = false;

    const wrong = await post("/wifi", { ssid: "Shop", password: "password1" });
    expect(wrong.status).toBe(400);
    expect(JSON.parse(wrong.body)).toEqual({ error: "That password did not work." });
    for (const body of ["", "{", { ssid: "Shop" }, { password: "password1" }]) {
      const answer = await post("/wifi", body);
      expect(answer.status).toBe(400);
      expect(JSON.parse(answer.body)).toEqual({ error: expect.stringMatching(/\.$/) });
    }
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("license codes", () => {
  const secure = SERVER.replace("http:", "https:");

  it("enrols for a 12 character code through the same request, and checks in at once", async () => {
    const { server, post, state } = await setup();

    const answer = await post("/pair", { serverUrl: secure, pairingCode: "ABCD-EFGH-JKLM" });

    expect(answer).toMatchObject({ status: 200 });
    expect(server.enrolments).toEqual([
      { code: "ABCDEFGHJKLM", serial: "10000000abcdef01", screenToken: null },
    ]);
    await vi.waitFor(() => expect(server.checkIns).toBe(1));
    expect(await state()).toEqual({
      status: "waiting",
      serial: "10000000abcdef01",
      connected: false,
      refused: false,
      online: true,
    });
  });

  it("answers 400 for a license code sent over http to a public host", async () => {
    const { server, post } = await setup();

    const answer = await post("/pair", { serverUrl: SERVER, pairingCode: "A".repeat(12) });

    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body).error).toContain("https://");
    expect(server.enrolments).toEqual([]);
  });

  it("answers 409 to a pairing code once enrolled", async () => {
    const { server, post, pair } = await setup();
    await post("/pair", { serverUrl: secure, pairingCode: "A".repeat(12) });

    const answer = await pair();

    expect(answer.status).toBe(409);
    expect(JSON.parse(answer.body).error).toContain("LyneSign");
    expect(server.syncs).toBe(0);
  });

  it("answers 500 when the card refuses to save the key", async () => {
    const { store, post } = await setup();
    vi.spyOn(store, "writeJson").mockRejectedValueOnce(new Error("read only"));

    const answer = await post("/pair", { serverUrl: secure, pairingCode: "A".repeat(12) });

    expect(answer.status).toBe(500);
    expect(JSON.parse(answer.body)).toEqual({
      error: "The license could not be saved on this player. Create a new license code.",
    });
  });
});

describe("reporting", () => {
  const report = async (state: () => Promise<PlayerState>) => {
    const current = await state();
    if (current.status !== "ready") throw new Error("The player is not paired.");
    return {
      contentKey: current.contentKey,
      mediaAssetId: IMG1,
      startedAt: new Date().toISOString(),
      durationSeconds: 10,
    };
  };

  it("queues a play record and answers 204", async () => {
    const { post, state } = await playing();

    const answer = await post("/aired", await report(state));

    expect(answer).toMatchObject({ status: 204, body: "" });
    expect(await readdir(join(dir, "queue"))).toHaveLength(1);
  });

  it("answers 400 for a report that is not an object", async () => {
    const { post } = await playing();

    for (const body of ["", "{", "null", "7"]) {
      expect((await post("/aired", body)).status).toBe(400);
    }
  });

  it("answers 500 and keeps running when the card refuses the record", async () => {
    const { queue, post, state } = await playing();
    vi.spyOn(queue, "add").mockRejectedValue(new Error("read only"));

    expect((await post("/aired", await report(state))).status).toBe(500);

    expect(logged).toHaveBeenCalled();
    expect((await state()).status).toBe("ready");
  });
});

describe("the page", () => {
  const poll = (showing: string) => ({ headers: { "x-lynesign-showing": showing } });

  it("tells the agent what it shows each time it asks for the state", async () => {
    const { send, agent } = await setup();
    const polled = vi.spyOn(agent, "pagePolled");

    // The kiosk and install scripts ask for the state too, and are not the page.
    for (const opts of [{}, poll("nonsense"), poll("content"), poll("idle")]) {
      expect((await send("/state", opts)).status).toBe(200);
    }

    expect(polled.mock.calls).toEqual([["content"], ["idle"]]);
  });

  it("tells the kiosk to leave the screen on when there are no hours", async () => {
    const { send } = await setup();
    expect((await send("/power")).body).toBe('{"power":"on"}');
    expect((await send("/power", { headers: { host: "evil.example" } })).status).toBe(403);
  });

  it("says whether the page has polled in the last minute", async () => {
    const { server, send } = await setup();
    const alive = async () => JSON.parse((await send("/page-alive")).body);

    server.uptime = 60_000;
    expect(await alive()).toEqual({ alive: true });
    server.uptime = 60_001;
    await send("/state");
    expect((await send("/page-alive")).body).toBe('{"alive":false}');

    await send("/state", poll("idle"));
    expect(await alive()).toEqual({ alive: true });
    expect((await send("/page-alive", { headers: { host: "evil.example" } })).status).toBe(403);
  });

  it("cannot be framed or have its type guessed, whatever is answered", async () => {
    const { send, post } = await playing();

    const answers = [
      await send("/"),
      await send("/", { method: "HEAD" }),
      await send("/state"),
      await send("/page-alive"),
      await send(`/media/${IMG1}`),
      await send(`/media/${IMG1}`, { headers: { range: "bytes=0-1" } }),
      await send(`/media/${IMG1}`, { headers: { range: "bytes=99-" } }),
      await send("/missing"),
      await send("/state", { headers: { host: "evil.example" } }),
      await send("/state", { method: "DELETE" }),
      await send("/aired", { method: "POST" }),
      await post("/aired", "{"),
      await post("/aired", {}),
      await post("/pair", {}),
    ];

    for (const { status, headers } of answers) {
      expect({ status, frame: headers["x-frame-options"] }).toEqual({ status, frame: "DENY" });
      expect(headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("does not log a request for a name that is no media id", async () => {
    const { send } = await setup();

    for (let i = 0; i < 3; i++) expect((await send("/media/Not.An.Id")).status).toBe(404);

    expect(logged).not.toHaveBeenCalled();
  });
});

describe("the device token", () => {
  it("never includes the device token in any response", async () => {
    const { send, post, pair, state, queue } = await setup();
    const answers = [await pair()];
    await vi.waitFor(async () => expect(JSON.stringify(await state())).toContain("/media/"));
    vi.spyOn(queue, "add").mockRejectedValue(new Error("read only"));
    const current = await state();
    const contentKey = current.status === "ready" ? current.contentKey : "";

    answers.push(
      await pair(),
      await post("/aired", {
        contentKey,
        mediaAssetId: IMG1,
        startedAt: new Date().toISOString(),
        durationSeconds: 1,
      }),
    );
    for (const path of [
      "/",
      "/state",
      `/media/${IMG1}`,
      "/media/device",
      "/media/..%2Fdevice.json",
      "/device.json",
      "/..%2Fdevice.json",
    ]) {
      answers.push(await send(path));
    }

    expect(JSON.stringify([answers, logged.mock.calls.map(String)])).not.toContain(TOKEN);
  });
});
