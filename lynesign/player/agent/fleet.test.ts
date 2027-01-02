import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CheckInReply, DeviceReport } from "../../src/lib/devices/types";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { HelperRequest, PlayerState, SyncResponse } from "../shared/protocol";
import { createAgent } from "./agent";
import { createFleet } from "./fleet";
import { createMediaCache } from "./media";
import { createQueue } from "./queue";
import { createStore } from "./store";

const SERVER = "https://signs.test";
const SCREEN = "cscreen00000001";
const OTHER_SCREEN = "cscreen00000002";
const IMG1 = "cimage000000001";
const IMG2 = "cimage000000002";
const SERIAL = "10000000abcdef01";
const CODE = "ABCDEFGHJKLM";
const KEY = "secret-device-key";

let dir: string;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-fleet-"));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await quiet(); // background work must not outlive its directory
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Lets everything already under way that does not wait on a gate finish. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));

const json = (status: number, body: unknown) => Response.json(body, { status });
const problem = (status: number, type: string) => json(status, { type, title: type });

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

function playing(mediaAssetId: string, screenId = SCREEN): SyncResponse {
  const item: ManifestItem = {
    id: `item-${mediaAssetId}`,
    mediaAssetId,
    kind: "IMAGE",
    url: `http://files.test/${mediaAssetId}`,
    durationSeconds: 10,
    mimeType: "image/png",
    width: 1920,
    height: 1080,
  };
  return {
    screenId,
    pollIntervalSeconds: 30,
    source: "playlist",
    campaign: null,
    schedule: null,
    playlist: { id: "cplaylist000001", items: [item] },
    canvas: null,
  };
}

const reply = (over: Partial<CheckInReply> = {}): CheckInReply => ({
  ok: true,
  screen: { kind: "keep" },
  timeZone: null,
  command: null,
  release: null,
  ...over,
});

const newToken = (deviceToken: string, screenId = SCREEN, over: Partial<CheckInReply> = {}) =>
  reply({
    screen: { kind: "use", screenId, deviceToken, pollIntervalSeconds: 45 },
    ...over,
  });

const hardware: Omit<DeviceReport, "screenId" | "failedVersion"> = {
  serial: SERIAL,
  model: "Raspberry Pi 4 Model B Rev 1.5",
  osVersion: "Debian GNU/Linux 12 (bookworm)",
  playerVersion: "dev",
  uptimeSeconds: 10,
  temperatureC: null,
  throttled: null,
  freeBytes: null,
  network: { type: "ethernet", ip: "192.168.1.20" },
  tv: null,
};

/** A server and its file store behind one fetch, and a card the player is started on. */
function setup() {
  const server = {
    /** The screen token it accepts. */
    token: "token-1",
    content: playing(IMG1),
    enrol: async (): Promise<Response> => json(200, { deviceKey: KEY }),
    checkin: async (): Promise<Response> => json(200, reply()),
    sync: null as null | (() => Promise<Response>),
    events: null as null | (() => Promise<Response>),
    down: false,
    /** What the file store answers for a release. */
    release: async (): Promise<Response> => new Response("release bytes"),
    downloads: 0,
    /** Every request to the player API, in order. */
    requests: [] as { url: string; authorization: string | null; body: unknown }[],
    pairs: 0,
  };
  const sent = (path: string) => server.requests.filter(({ url }) => url.endsWith(`/${path}`));
  const reports = () => sent("checkin").map(({ body }) => body as DeviceReport);

  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (server.down) throw new TypeError("fetch failed");
    const url = new URL(String(input));
    if (url.pathname === "/release.lsrelease") {
      server.downloads += 1;
      return server.release();
    }
    if (!url.pathname.startsWith("/api/player/")) {
      return new Response("picture", {
        headers: { "content-type": "image/png", "content-length": "7" },
      });
    }
    const authorization = new Headers(init?.headers).get("authorization");
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
    server.requests.push({ url: url.href, authorization, body });
    const path = url.pathname.slice("/api/player/".length);
    if (path === "enroll") return server.enrol();
    if (path === "checkin") return server.checkin();
    if (path === "pair") {
      server.pairs += 1;
      return json(200, {
        deviceToken: server.token,
        screenId: SCREEN,
        pollIntervalSeconds: 20,
      });
    }
    if (path === "sync" && server.sync) return server.sync();
    if (path === "events" && server.events) return server.events();
    if (authorization !== `Bearer ${server.token}`) return problem(401, "unauthorized");
    if (path === "sync") return json(200, server.content);
    if (path === "heartbeat") return json(200, { ok: true });
    return json(200, { accepted: (body as { events: unknown[] }).events.length });
  };

  const exit = vi.fn<() => void>();
  const pi = {
    timeZone: "Europe/London" as string | null,
    builtInUrl: "",
    serial: SERIAL,
    /** Milliseconds on the monotonic clock. */
    uptime: 0,
    /** Whether a display is connected, or null when that cannot be told. */
    display: true as boolean | null,
    connected: true,
  };

  /** A program start on the same card. */
  async function start() {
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
      now: () => new Date("2026-12-30T12:00:00.000Z"),
      uptime: () => pi.uptime,
    });
    const fleet = createFleet({
      agent,
      store,
      dataDir: dir,
      helperDir: join(dir, "helper"),
      uptime: () => pi.uptime,
      fetch,
      serial: pi.serial || null,
      builtInUrl: pi.builtInUrl,
      report: async () => hardware,
      display: async () => pi.display,
      connected: () => pi.connected,
      timeZone: async () => pi.timeZone,
      exit,
    });
    await agent.load();
    await fleet.load();
    return { agent, store, queue, media, fleet };
  }

  return { server, pi, exit, sent, reports, start };
}

const WAITING = {
  status: "waiting",
  serial: SERIAL,
  connected: true,
  refused: false,
  online: true,
};

const ready = (state: PlayerState) => {
  if (state.status !== "ready") throw new Error(`The player is ${state.status}.`);
  return state;
};

const urls = (state: PlayerState) =>
  state.status === "ready" && state.content.kind === "playlist"
    ? state.content.items.map((item) => item.url)
    : [];

const read = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(join(dir, name), "utf8"));

const files = async (folder = "") => (await readdir(join(dir, folder)).catch(() => [])).sort();

async function requests(): Promise<HelperRequest[]> {
  const names = await files("requests");
  return Promise.all(names.map(async (name) => (await read(`requests/${name}`)) as HelperRequest));
}

/** Paired with a screen as a customer's player is, with its picture on the card. */
async function paired() {
  const parts = setup();
  const player = await parts.start();
  expect(await player.fleet.pair(SERVER, "CODE2345")).toEqual({ ok: true });
  await player.agent.syncOnce();
  await vi.waitFor(() => expect(urls(player.fleet.state())).toEqual([`/media/${IMG1}`]));
  await vi.waitFor(async () => expect(await files()).toContain("content.json"));
  await quiet();
  return { ...parts, ...player };
}

/** Enrolled, and not yet given a screen. */
async function enrolled() {
  const parts = setup();
  parts.server.checkin = async () => json(200, reply({ screen: { kind: "none" } }));
  const player = await parts.start();
  expect(await player.fleet.enrol(SERVER, CODE)).toEqual({ ok: true });
  return { ...parts, ...player };
}

/** Enrolled and playing the screen it was paired with. */
async function assigned() {
  const parts = await paired();
  expect(await parts.fleet.enrol(SERVER, CODE)).toEqual({ ok: true });
  return parts;
}

describe("enrolling", () => {
  it("keeps the key and waits to be set up", async () => {
    const { server, start, sent } = setup();
    const { fleet } = await start();
    expect(fleet.enrolled()).toBe(false);
    expect(fleet.state()).toEqual({
      status: "unpaired",
      serverUrl: "",
      serial: SERIAL,
      connected: true,
    });

    expect(await fleet.enrol(SERVER, "abcd-efgh-jklm")).toEqual({ ok: true });

    expect(sent("enroll")[0].body).toEqual({ code: CODE, serial: SERIAL, screenToken: null });
    expect(fleet.enrolled()).toBe(true);
    expect(fleet.state()).toEqual(WAITING);
    expect(await read("identity.json")).toEqual({ serverUrl: SERVER, deviceKey: KEY });
    const restarted = (await start()).fleet;
    expect(restarted.state()).toEqual({ ...WAITING, online: false });
    await restarted.checkInOnce();
    expect(restarted.state()).toEqual(WAITING);
    expect(server.pairs).toBe(0);
  });

  it("gives its screen token and keeps playing", async () => {
    const { fleet, sent, reports } = await paired();
    const before = ready(fleet.state());

    expect(await fleet.enrol("", CODE)).toEqual({ ok: true });
    await fleet.checkInOnce();

    expect(sent("enroll")[0].body).toMatchObject({ screenToken: "token-1" });
    expect(reports()[0].screenId).toBe(SCREEN);
    expect(fleet.state()).toEqual(before);
  });

  it("moves a paired player to the https address it enrolled at", async () => {
    const parts = setup();
    const { fleet, agent } = await parts.start();
    await fleet.pair("http://signs.test", "CODE2345");
    await agent.syncOnce();
    await vi.waitFor(() => expect(urls(fleet.state())).toEqual([`/media/${IMG1}`]));
    const before = ready(fleet.state());

    await fleet.enrol(SERVER, CODE);
    await agent.syncOnce();

    expect(fleet.state()).toEqual(before);
    expect(parts.sent("sync").at(-1)!.url).toBe(`${SERVER}/api/player/sync`);
    expect(await read("settings.json")).toEqual({ serverUrl: SERVER });
  });

  it("says why it could not enrol, and stays as it was", async () => {
    const { server, pi, start } = setup();
    const { fleet } = await start();

    server.enrol = async () => problem(404, "not_found");
    expect(await fleet.enrol(SERVER, CODE)).toEqual({
      error: "That license code was not recognized.",
    });
    const unreachable = {
      error: "The server could not be reached. Check the address and the network.",
    };
    server.enrol = async () => problem(429, "too_many_tries");
    expect(await fleet.enrol(SERVER, CODE)).toEqual({
      error: "Too many tries. Wait 15 minutes and try again.",
    });
    server.enrol = async () => new Response("<html></html>");
    expect(await fleet.enrol(SERVER, CODE)).toEqual(unreachable);
    server.down = true;
    expect(await fleet.enrol(SERVER, CODE)).toEqual(unreachable);
    expect(await fleet.enrol("", CODE)).toEqual({ error: "Enter the server address." });
    expect(fleet.enrolled()).toBe(false);
    expect(await files()).not.toContain("identity.json");

    pi.serial = "";
    const nameless = (await start()).fleet;
    expect(await nameless.enrol(SERVER, CODE)).toEqual({
      error: "This computer has no serial number, so it cannot use a license code.",
    });
  });

  it("uses http only on this computer or a local network", async () => {
    const { start, sent } = setup();
    const { fleet } = await start();
    const refused = {
      error: "Use an https:// address. http:// works only on a local network.",
    };

    for (const address of [
      "http://signs.test",
      "http://8.8.8.8",
      "http://172.32.0.1",
      "http://local.signs.test",
      "http://[2001:db8::1]",
      "ftp://192.168.1.2",
      "signs.test",
    ]) {
      expect({ address, result: await fleet.enrol(address, CODE) }).toEqual({
        address,
        result: refused,
      });
    }
    expect(sent("enroll")).toEqual([]);

    for (const address of [
      "http://localhost:3000",
      "http://127.0.0.1",
      "http://signbox.local:3000",
      "http://10.1.2.3",
      "http://172.16.0.1",
      "http://192.168.1.5:3000",
      "http://[::1]:3000",
      "http://[fd00::1]",
      "https://signs.test",
    ]) {
      expect({ address, result: await fleet.enrol(address, CODE) }).toEqual({
        address,
        result: { ok: true },
      });
    }
  });

  it("uses the stored address, or the one built in, when none is given", async () => {
    const { pi, start, sent } = setup();
    pi.builtInUrl = "https://built.test";
    const first = await start();
    expect(first.fleet.state()).toMatchObject({ serverUrl: "https://built.test" });

    await first.fleet.pair("", "CODE2345");
    expect(sent("pair")[0].url).toBe("https://built.test/api/player/pair");

    await first.agent.drop();
    await first.fleet.pair(SERVER, "CODE2345");
    await first.agent.drop();
    expect(first.fleet.state()).toMatchObject({ serverUrl: SERVER });
    await first.fleet.enrol(" ", CODE);
    expect(sent("enroll")[0].url).toBe(`${SERVER}/api/player/enroll`);
  });

  it("refuses a pairing code once enrolled, and sends nothing", async () => {
    const { fleet, server, sent } = await enrolled();

    expect(await fleet.pair(SERVER, "CODE2345")).toEqual({
      error: "This player gets its screen from LyneSign. A pairing code cannot be used on it.",
    });
    expect(server.pairs).toBe(0);
    expect(sent("pair")).toEqual([]);
  });

  it("refuses a pairing while it is enrolling", async () => {
    const { server, start } = setup();
    const { fleet } = await start();
    const slow = gate();
    server.enrol = async () => {
      await slow.opened;
      return json(200, { deviceKey: KEY });
    };

    const enrolment = fleet.enrol(SERVER, CODE);
    expect(await fleet.pair(SERVER, "CODE2345")).toHaveProperty("error");
    slow.open();
    await enrolment;

    expect(server.pairs).toBe(0);
  });

  it("never puts the key in the state or the log", async () => {
    const { fleet, server } = await enrolled();
    server.checkin = async () => problem(401, "unauthorized");

    await fleet.checkInOnce();

    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify([fleet.state(), logged.mock.calls.map(String)])).not.toContain(KEY);
  });
});

describe("a request left half written by a power cut", () => {
  it("is removed at the start, password and all", async () => {
    const { start } = setup();
    await mkdir(join(dir, "requests"));
    await writeFile(join(dir, "requests", "one.json.tmp"), '{"password":"secret"}');
    await writeFile(join(dir, "requests", "two.json"), "{}");

    await start();

    expect(await files("requests")).toEqual(["two.json"]);
  });
});

describe("a key that cannot be read", () => {
  /** A folder of that name makes reading fail with something other than a missing file. */
  const spoil = () => mkdir(join(dir, "identity.json"));

  it("leaves the player not enrolled, says so, and leaves the file alone", async () => {
    const { start, sent } = setup();
    await spoil();

    const { fleet } = await start();
    await fleet.checkInOnce();

    expect(fleet.enrolled()).toBe(false);
    expect(fleet.state()).toMatchObject({ status: "unpaired" });
    expect(sent("checkin")).toEqual([]);
    expect(logged).toHaveBeenCalledWith("Reading the license failed.", expect.anything());
    expect((await stat(join(dir, "identity.json"))).isDirectory()).toBe(true);
  });

  it("does not stop playback", async () => {
    const { start } = await paired();
    await spoil();

    const restarted = await start();

    expect(urls(restarted.fleet.state())).toEqual([`/media/${IMG1}`]);
  });
});

describe("a bench Pi whose enrolment is removed before it ships", () => {
  it("asks for a license code again, with the built-in address, and enrols", async () => {
    const { server, pi, start, sent } = setup();
    pi.builtInUrl = "https://built.test";
    server.checkin = async () => json(200, reply({ screen: { kind: "none" } }));
    const bench = await start();
    expect(await bench.fleet.enrol("", CODE)).toEqual({ ok: true });
    await bench.fleet.checkInOnce();

    await rm(join(dir, "identity.json"));
    const onSite = await start();

    expect(onSite.fleet.state()).toEqual({
      status: "unpaired",
      serverUrl: "https://built.test",
      serial: SERIAL,
      connected: true,
    });
    expect(await onSite.fleet.enrol("https://built.test", CODE)).toEqual({ ok: true });
    expect(sent("enroll")[1].body).toEqual({ code: CODE, serial: SERIAL, screenToken: null });
    expect(onSite.fleet.state()).toEqual(WAITING);
  });
});

describe("a Pi whose key is refused", () => {
  const refuse = async () => problem(401, "unauthorized");

  async function enrolled() {
    const parts = setup();
    const player = await parts.start();
    await player.fleet.enrol(SERVER, CODE);
    return { ...parts, ...player };
  }

  it("says so, until a check-in works again", async () => {
    const { fleet, server } = await enrolled();
    server.checkin = refuse;

    await fleet.checkInOnce();
    expect(fleet.state()).toEqual({ ...WAITING, refused: true });

    // Losing the network says nothing about the key.
    server.down = true;
    await fleet.checkInOnce();
    expect(fleet.state()).toEqual({ ...WAITING, refused: true, online: false });

    server.down = false;
    server.checkin = async () => json(200, reply());
    await fleet.checkInOnce();
    expect(fleet.state()).toEqual(WAITING);
  });

  it("stops saying so once a new license code is taken", async () => {
    const { fleet, server } = await enrolled();
    server.checkin = refuse;
    await fleet.checkInOnce();

    expect(await fleet.enrol("", CODE)).toEqual({ ok: true });

    expect(fleet.state()).toEqual(WAITING);
  });

  it("does not say so for a check-in that fails or cannot be read", async () => {
    const { fleet, server, pi } = await enrolled();

    for (const answer of [
      async () => problem(500, "internal"),
      async () => problem(400, "validation"),
      async () => new Response("<html>Sign in to the Wi-Fi</html>", { status: 401 }),
    ]) {
      server.checkin = answer;
      await fleet.checkInOnce();
      expect(fleet.state()).toEqual({ ...WAITING, online: false });
    }
    server.down = true;
    pi.connected = false;
    await fleet.checkInOnce();
    expect(fleet.state()).toEqual({ ...WAITING, connected: false, online: false });
  });

  it.each([
    ["an error", async () => problem(500, "internal")],
    ["something that is not a reply", async () => json(200, { ok: true })],
  ])("logs a check-in answered with %s, once until one works", async (_label, answer) => {
    const { fleet, server } = await enrolled();
    const complaints = () =>
      logged.mock.calls.filter(([message]) => String(message).includes("check-in got no reply"));

    server.checkin = answer;
    await fleet.checkInOnce();
    await fleet.checkInOnce();
    expect(complaints()).toHaveLength(1);

    server.checkin = async () => json(200, reply());
    await fleet.checkInOnce();
    server.checkin = answer;
    await fleet.checkInOnce();
    expect(complaints()).toHaveLength(2);
  });

  it("says that LyneSign is reached again once it is", async () => {
    const { fleet, server } = await enrolled();
    server.down = true;
    await fleet.checkInOnce();
    expect(fleet.state()).toEqual({ ...WAITING, online: false });

    server.down = false;
    await fleet.checkInOnce();

    expect(fleet.state()).toEqual(WAITING);
  });

  it("keeps playing while its screen token still works", async () => {
    const { fleet, server } = await paired();
    await fleet.enrol(SERVER, CODE);
    server.checkin = refuse;
    const before = ready(fleet.state());

    await fleet.checkInOnce();

    expect(fleet.state()).toEqual(before);
  });
});

describe("checking in", () => {
  it("sends nothing from a player that is not enrolled", async () => {
    const { fleet, sent } = await paired();

    await fleet.checkInOnce();

    expect(sent("checkin")).toEqual([]);
  });

  it("reports with the device key", async () => {
    const { fleet, sent } = await enrolled();

    await fleet.checkInOnce();

    expect(sent("checkin")[0]).toEqual({
      url: `${SERVER}/api/player/checkin`,
      authorization: `Bearer ${KEY}`,
      body: { ...hardware, screenId: null, failedVersion: null },
    });
  });

  it("takes the screen it is given and plays it", async () => {
    const { fleet, server, sent } = await enrolled();
    server.checkin = async () => json(200, newToken("token-1"));

    await fleet.checkInOnce();

    expect(await read("device.json")).toEqual({
      deviceToken: "token-1",
      screenId: SCREEN,
      pollIntervalSeconds: 45,
    });
    await vi.waitFor(() => expect(urls(fleet.state())).toEqual([`/media/${IMG1}`]));
    expect(sent("heartbeat").length).toBeGreaterThan(0);
  });

  it("changes nothing for keep", async () => {
    const { fleet, server, exit } = await assigned();
    const before = ready(fleet.state());
    server.checkin = async () => json(200, reply());

    await fleet.checkInOnce();

    expect(fleet.state()).toEqual(before);
    expect(exit).not.toHaveBeenCalled();
    expect(await requests()).toEqual([]);
  });

  it("drops the content when it has no screen", async () => {
    const { fleet, server, agent, queue } = await assigned();
    await agent.aired({
      contentKey: ready(fleet.state()).contentKey,
      mediaAssetId: IMG1,
      startedAt: "2026-12-30T11:59:50.000Z",
      durationSeconds: 10,
    });
    server.checkin = async () => json(200, reply({ screen: { kind: "none" } }));
    const clear = vi.spyOn(queue, "clear");

    await fleet.checkInOnce();
    await fleet.checkInOnce();

    expect(fleet.state()).toEqual(WAITING);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(await files()).not.toContain("content.json");
    expect(await files()).not.toContain("device.json");
    expect(await files()).toContain("identity.json");
    expect(await files("queue")).toEqual([]);
    await vi.waitFor(async () => expect(await files("media")).toEqual([]));
  });

  it("changes nothing when it fails or cannot be read", async () => {
    const { fleet, server, exit } = await assigned();
    const before = ready(fleet.state());
    const command = { command: "reboot" as const, timeZone: "Asia/Tokyo" };

    server.down = true;
    await fleet.checkInOnce();
    server.down = false;
    for (const answer of [
      () => problem(401, "unauthorized"),
      () => problem(400, "validation_error"),
      () => problem(500, "internal_error"),
      () => new Response("<html></html>"),
      () => json(200, { ok: true }),
      () => json(200, { ...reply(command), ok: false }),
      () => json(200, { ...reply(command), screen: { kind: "other" } }),
      () => json(200, { ...reply(command), screen: { kind: "use", screenId: SCREEN } }),
      () => json(200, { ...newToken("", SCREEN, command) }),
      () => json(200, { ...reply(command), timeZone: 5 }),
    ]) {
      server.checkin = async () => answer();
      await fleet.checkInOnce();
    }

    expect(fleet.state()).toEqual(before);
    expect(fleet.enrolled()).toBe(true);
    expect(exit).not.toHaveBeenCalled();
    expect(await requests()).toEqual([]);
    expect(await read("device.json")).toMatchObject({ deviceToken: "token-1" });
  });

  it("joins a check-in that is already running", async () => {
    const { fleet, server, sent } = await enrolled();
    const slow = gate();
    server.checkin = async () => {
      await slow.opened;
      return json(200, reply());
    };

    const both = Promise.all([fleet.checkInOnce(), fleet.checkInOnce()]);
    slow.open();
    await both;

    expect(sent("checkin")).toHaveLength(1);
  });

  it.each(["sync", "heartbeat", "events"] as const)(
    "reports no screen once %s rejects the token, and takes the new one",
    async (route) => {
      const { fleet, server, agent, reports } = await assigned();
      await agent.aired({
        contentKey: ready(fleet.state()).contentKey,
        mediaAssetId: IMG1,
        startedAt: "2026-12-30T11:59:50.000Z",
        durationSeconds: 10,
      });

      if (route === "events") {
        // The records are sent after a heartbeat the server took.
        server.events = async () => problem(401, "unauthorized");
        await agent.heartbeatOnce();
      } else {
        server.token = "token-2";
        await (route === "sync" ? agent.syncOnce() : agent.heartbeatOnce());
      }
      await vi.waitFor(() => expect(fleet.state().status).toBe("waiting"));

      server.events = null;
      server.token = "token-2";
      server.checkin = async () => json(200, newToken("token-2"));
      await fleet.checkInOnce();

      expect(reports().at(-1)!.screenId).toBeNull();
      await vi.waitFor(() => expect(urls(fleet.state())).toEqual([`/media/${IMG1}`]));
    },
  );

  it("erases the content and records before it takes another screen", async () => {
    const { fleet, server, agent, queue } = await assigned();
    await agent.aired({
      contentKey: ready(fleet.state()).contentKey,
      mediaAssetId: IMG1,
      startedAt: "2026-12-30T11:59:50.000Z",
      durationSeconds: 10,
    });
    server.token = "token-2";
    server.content = playing(IMG2, OTHER_SCREEN);
    server.checkin = async () => json(200, newToken("token-2", OTHER_SCREEN));
    const clear = vi.spyOn(queue, "clear");

    await fleet.checkInOnce();

    expect(clear).toHaveBeenCalled();
    expect(await files("queue")).toEqual([]);
    await vi.waitFor(() => expect(urls(fleet.state())).toEqual([`/media/${IMG2}`]));
    await vi.waitFor(async () => expect(await files("media")).toEqual([IMG2, `${IMG2}.json`]));
  });

  it("keeps the screen up through a new token, and ignores answers for the old one", async () => {
    const { fleet, server, agent } = await assigned();
    const before = ready(fleet.state());
    const slow = gate();
    server.sync = async () => {
      await slow.opened;
      return problem(401, "unauthorized");
    };
    const old = agent.syncOnce();
    server.token = "token-2";
    server.checkin = async () => {
      server.sync = null;
      return json(200, newToken("token-2"));
    };

    await fleet.checkInOnce();
    slow.open();
    await old;
    await quiet();

    expect(fleet.state()).toEqual(before);
    expect(await read("device.json")).toMatchObject({ deviceToken: "token-2" });
  });

  it("stores the new token before it obeys a command", async () => {
    const { fleet, server, exit } = await enrolled();
    let stored: unknown;
    exit.mockImplementation(() => {
      stored = readFileSync(join(dir, "device.json"), "utf8");
    });
    server.checkin = async () => json(200, newToken("token-1", SCREEN, { command: "restart-player" }));

    await fleet.checkInOnce();

    expect(exit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stored as string)).toMatchObject({ deviceToken: "token-1" });
  });

  it("obeys no command when the new token cannot be stored", async () => {
    const { fleet, server, exit, store } = await enrolled();
    server.checkin = async () => json(200, newToken("token-1", SCREEN, { command: "restart-player" }));
    vi.spyOn(store, "writeJson").mockRejectedValue(new Error("read only"));

    await expect(fleet.checkInOnce()).rejects.toThrow("read only");

    expect(exit).not.toHaveBeenCalled();
    expect(fleet.state().status).toBe("waiting");
  });

  it("asks the helper to restart the Pi", async () => {
    const { fleet, server, exit } = await enrolled();
    server.checkin = async () =>
      json(200, reply({ screen: { kind: "none" }, command: "reboot" }));

    await fleet.checkInOnce();

    const [request] = await requests();
    expect(request).toEqual({
      id: expect.stringMatching(/^[0-9a-z-]+$/),
      action: "reboot",
      // By which the helper knows a request left over from before a restart.
      made: { boot: expect.any(String), uptime: expect.any(Number) },
    });
    expect(await files("requests")).toEqual([`${request.id}.json`]);
    expect(exit).not.toHaveBeenCalled();
  });

  it("obeys the command when the time zone cannot be asked for", async () => {
    const { fleet, server, exit } = await enrolled();
    // A file where the folder of requests belongs.
    await writeFile(join(dir, "requests"), "");
    server.checkin = async () =>
      json(
        200,
        reply({
          screen: { kind: "none" },
          timeZone: "America/New_York",
          command: "restart-player",
        }),
      );

    await fleet.checkInOnce();

    expect(exit).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith("Setting the time zone failed.", expect.anything());
  });

  it("asks the helper for a time zone that changed, once, oldest first", async () => {
    const { fleet, server, pi } = await enrolled();
    const answer = (timeZone: string | null) =>
      (server.checkin = async () => json(200, reply({ screen: { kind: "none" }, timeZone })));

    answer(null);
    await fleet.checkInOnce();
    answer("Europe/London");
    await fleet.checkInOnce();
    expect(await requests()).toEqual([]);

    // Until the helper has done it, the Pi still says the old one.
    answer("America/New_York");
    await fleet.checkInOnce();
    await fleet.checkInOnce();
    pi.timeZone = "America/New_York";
    await fleet.checkInOnce();
    answer("Europe/London");
    await fleet.checkInOnce();

    expect((await requests()).map((r) => r.action === "timezone" && r.zone)).toEqual([
      "America/New_York",
      "Europe/London",
    ]);
  });
});

const VERSION = "20270101.0300";
const offer = (version = VERSION) => ({
  id: "crelease00000001",
  version,
  url: "https://files.test/release.lsrelease?signature=private",
});

describe("installing a release", () => {
  /** Enrolled, with a reply that names a release. */
  async function offered(version = VERSION) {
    const parts = await enrolled();
    parts.server.checkin = async () =>
      json(200, reply({ screen: { kind: "none" }, release: offer(version) }));
    return parts;
  }

  const asked = async () =>
    (await requests()).flatMap((r) => (r.action === "install" ? [r.file] : []));
  const forget = () => rm(join(dir, "requests"), { recursive: true, force: true });

  it("downloads it and then asks the helper to install it", async () => {
    const { fleet, server } = await offered();

    await fleet.checkInOnce();

    await vi.waitFor(async () => expect(await asked()).toEqual([`${VERSION}.lsrelease`]));
    expect(await files("incoming")).toEqual([`${VERSION}.lsrelease`]);
    expect(await readFile(join(dir, "incoming", `${VERSION}.lsrelease`), "utf8")).toBe(
      "release bytes",
    );
    expect(server.downloads).toBe(1);
  });

  it("does not ask again while its request waits", async () => {
    const { fleet, server, pi, start } = await offered();
    await fleet.checkInOnce();
    await vi.waitFor(async () => expect(await asked()).toHaveLength(1));

    pi.uptime += 60 * 60_000;
    await fleet.checkInOnce();
    const restarted = (await start()).fleet;
    await restarted.checkInOnce();
    await quiet();

    expect(server.downloads).toBe(1);
    expect(await asked()).toHaveLength(1);
  });

  it("gives the helper 10 minutes before it asks for the same version again", async () => {
    const { fleet, server, pi } = await offered();
    await fleet.checkInOnce();
    await vi.waitFor(async () => expect(await asked()).toHaveLength(1));
    // The helper takes the request before it acts on it.
    await forget();

    pi.uptime += 9 * 60_000;
    await fleet.checkInOnce();
    await quiet();
    expect(server.downloads).toBe(1);

    pi.uptime += 2 * 60_000;
    await fleet.checkInOnce();
    await vi.waitFor(async () => expect(await asked()).toHaveLength(1));
    expect(server.downloads).toBe(2);
  });

  it("leaves nothing behind a download that failed, and tries again", async () => {
    const { fleet, server } = await offered();

    for (const failure of [
      async () => new Response("gone", { status: 403 }),
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("half"));
              controller.error(new TypeError("terminated"));
            },
          }),
        ),
    ]) {
      server.release = failure;
      await fleet.checkInOnce();
      await quiet();
      expect(await asked()).toEqual([]);
      expect((await files("incoming")).filter((f) => f.endsWith(".lsrelease"))).toEqual([]);
    }
    // The link holds a key to the file store.
    expect(logged.mock.calls.map(String).join()).not.toContain("private");

    server.release = async () => new Response("release bytes");
    await fleet.checkInOnce();
    await vi.waitFor(async () => expect(await asked()).toHaveLength(1));
  });

  it.each(["../20270101.0300", "20270101.0300/x", "", "latest"])(
    "takes no release named %j",
    async (version) => {
      const { fleet, server } = await offered(version);

      await fleet.checkInOnce();
      await quiet();

      expect(server.downloads).toBe(0);
      expect(await asked()).toEqual([]);
    },
  );

  it("waits when a command came with it", async () => {
    const { fleet, server } = await enrolled();
    server.checkin = async () =>
      json(200, reply({ screen: { kind: "none" }, command: "reboot", release: offer() }));

    await fleet.checkInOnce();
    await quiet();

    expect(server.downloads).toBe(0);
    expect((await requests()).map((r) => r.action)).toEqual(["reboot"]);
  });

  it("reports the version that was rolled back, and does not fetch it", async () => {
    await mkdir(join(dir, "helper"), { recursive: true });
    await writeFile(join(dir, "helper", "failed.json"), JSON.stringify({ version: VERSION }));
    const { fleet, server, reports } = await offered();

    await fleet.checkInOnce();
    await quiet();

    expect(reports().at(-1)!.failedVersion).toBe(VERSION);
    expect(server.downloads).toBe(0);
  });

  it.each(["{not json", '{"version":5}', '{"version":"x"}'])(
    "reports no failure from the file %j",
    async (content) => {
      await mkdir(join(dir, "helper"), { recursive: true });
      await writeFile(join(dir, "helper", "failed.json"), content);
      const { fleet, reports } = await enrolled();

      await fleet.checkInOnce();

      expect(reports()[0].failedVersion).toBeNull();
    },
  );
});

/** The page asking what to show every 2 seconds, as it does, for this long. */
function pollFor(
  agent: ReturnType<typeof createAgent>,
  pi: { uptime: number },
  milliseconds: number,
) {
  agent.pagePolled("idle");
  for (let time = 0; time < milliseconds; time += 2000) {
    pi.uptime += 2000;
    agent.pagePolled("idle");
  }
}

const healthy = () => read("healthy.json").catch(() => null);
const noDisplay = () => read("no-display.json").catch(() => null);

describe("saying that the program works", () => {
  it("writes its version once it checks in with a page that has run for 2 minutes", async () => {
    const { fleet, agent, pi } = await enrolled();
    await fleet.checkInOnce();
    // The browser has not asked for anything yet.
    expect(await healthy()).toBeNull();

    pollFor(agent, pi, 110_000);
    await fleet.checkInOnce();
    expect(await healthy()).toBeNull();

    pollFor(agent, pi, 10_000);
    await fleet.checkInOnce();
    expect(await healthy()).toEqual({ version: "dev" });
  });

  it("never says so for a page that asked once and went silent", async () => {
    const { fleet, agent, pi } = await enrolled();

    agent.pagePolled("idle");
    for (let checkIn = 0; checkIn < 10; checkIn++) {
      await fleet.checkInOnce();
      pi.uptime += 30_000;
    }

    expect(await healthy()).toBeNull();
  });

  it("starts the 2 minutes again after the page has been silent", async () => {
    const { fleet, agent, pi } = await enrolled();

    // As a page that dies and is opened again, over and over.
    for (let opening = 0; opening < 5; opening++) {
      pollFor(agent, pi, 100_000);
      await fleet.checkInOnce();
      pi.uptime += 61_000;
    }
    expect(await healthy()).toBeNull();

    pollFor(agent, pi, 120_000);
    await fleet.checkInOnce();
    expect(await healthy()).toEqual({ version: "dev" });
  });

  it("writes nothing when the check-in does not work", async () => {
    const { fleet, server, agent, pi } = await enrolled();
    pollFor(agent, pi, 180_000);

    for (const answer of [
      () => problem(401, "unauthorized"),
      () => problem(500, "internal_error"),
      () => new Response("<html></html>"),
    ]) {
      server.checkin = async () => answer();
      await fleet.checkInOnce();
    }

    expect(await healthy()).toBeNull();
  });
});

describe("with no display connected", () => {
  it("says that instead of that it works", async () => {
    const { fleet, agent, pi } = await enrolled();
    pi.display = false;
    pollFor(agent, pi, 180_000);

    await fleet.checkInOnce();

    expect(await healthy()).toBeNull();
    expect(await noDisplay()).toEqual({
      version: "dev",
      boot: expect.any(String),
      uptime: expect.any(Number),
    });
  });

  it("takes it back once one is, and wants 2 minutes of the page with it", async () => {
    const { fleet, agent, pi } = await enrolled();
    pi.display = false;
    pollFor(agent, pi, 180_000);
    await fleet.checkInOnce();

    pi.display = true;
    await fleet.checkInOnce();
    expect(await noDisplay()).toBeNull();
    expect(await healthy()).toBeNull();

    pollFor(agent, pi, 110_000);
    await fleet.checkInOnce();
    expect(await healthy()).toBeNull();
    pollFor(agent, pi, 10_000);
    await fleet.checkInOnce();
    expect(await healthy()).toEqual({ version: "dev" });
  });

  it("says so only when the check-in works, and takes it back either way", async () => {
    const { fleet, server, pi } = await enrolled();
    const working = server.checkin;
    pi.display = false;

    server.checkin = async () => problem(500, "internal_error");
    await fleet.checkInOnce();
    expect(await noDisplay()).toBeNull();

    server.checkin = working;
    await fleet.checkInOnce();
    expect(await noDisplay()).not.toBeNull();

    pi.display = true;
    server.checkin = async () => problem(500, "internal_error");
    await fleet.checkInOnce();
    expect(await noDisplay()).toBeNull();
  });

  it("behaves as with one when it cannot be told", async () => {
    const { fleet, agent, pi } = await enrolled();
    pi.display = null;
    pollFor(agent, pi, 120_000);

    await fleet.checkInOnce();

    expect(await healthy()).toEqual({ version: "dev" });
    expect(await noDisplay()).toBeNull();
  });
});

describe("while the screen sleeps", () => {
  // Releases are installed at night, when a screen with hours is dark.
  it("holds a new version's trial until the screen can be seen", async () => {
    const { fleet, agent, server, pi } = await assigned();
    // Monday 4 January 2027, 09:00 in Houston, an hour before opening.
    const start = Date.parse("2027-01-04T15:00:00.000Z");
    const began = pi.uptime;
    server.sync = async () =>
      Response.json(
        {
          ...server.content,
          hours: {
            timeZone: "America/Chicago",
            week: [null, [600, 1080], null, null, null, null, null],
          },
        },
        { headers: { date: new Date(start + pi.uptime - began).toUTCString() } },
      );
    await agent.syncOnce();

    pollFor(agent, pi, 180_000);
    await fleet.checkInOnce();
    expect(await healthy()).toBeNull();
    expect(await noDisplay()).toMatchObject({ version: "dev" });

    pi.uptime += 60 * 60_000;
    await fleet.checkInOnce();
    expect(await noDisplay()).toBeNull();
    expect(await healthy()).toBeNull();

    pollFor(agent, pi, 130_000);
    await fleet.checkInOnce();
    expect(await healthy()).toEqual({ version: "dev" });
  });
});
