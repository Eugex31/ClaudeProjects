import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiredEvent, SyncResponse } from "../shared/protocol";
import { createServerClient } from "./server-client";

const TOKEN = "secret-token";

const idleSync: SyncResponse = {
  screenId: "screen1",
  pollIntervalSeconds: 30,
  source: "none",
  campaign: null,
  schedule: null,
  playlist: null,
  canvas: null,
};

const event: AiredEvent = {
  id: "e1",
  screenId: "screen1",
  source: "playlist",
  airedAt: "2026-12-26T12:00:00.000Z",
  durationSeconds: 10,
};

const json = (status: number, body: unknown) => Response.json(body, { status });
const html = (status: number) =>
  new Response("<html>Sign in</html>", { status, headers: { "content-type": "text/html" } });

function clientFor(respond: () => Response | Promise<Response>, serverUrl = "http://server.test") {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => respond());
  return { fetch, client: createServerClient(serverUrl, fetch) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createServerClient", () => {
  it("treats an HTML 200 and an HTML 401 as unreachable", async () => {
    for (const status of [200, 401]) {
      const { client } = clientFor(() => html(status));

      expect(await client.pair("CODE")).toEqual({ kind: "unreachable" });
      expect(await client.sync(TOKEN)).toEqual({ kind: "unreachable" });
      expect(await client.heartbeat(TOKEN, { lowSpace: false })).toEqual({ kind: "unreachable" });
      expect(await client.events(TOKEN, [event])).toEqual({ kind: "unreachable" });
    }
  });

  it("sends each request in the shape the server expects", async () => {
    const paired = { deviceToken: TOKEN, screenId: "screen1", pollIntervalSeconds: 30 };
    const answers = [paired, idleSync, { ok: true }, { accepted: 1, duplicates: 0, dropped: 0 }];
    const { fetch, client } = clientFor(() => json(200, answers.shift()), " http://server.test/ ");

    expect(await client.pair("CODE")).toEqual({ kind: "ok", data: paired });
    expect(await client.sync(TOKEN)).toEqual({ kind: "ok", data: idleSync });
    expect((await client.heartbeat(TOKEN, { lowSpace: true })).kind).toBe("ok");
    expect((await client.events(TOKEN, [event])).kind).toBe("ok");

    const sent = fetch.mock.calls.map(([url, init]) => [
      init?.method,
      url,
      new Headers(init?.headers).get("authorization"),
      init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    ]);
    const bearer = `Bearer ${TOKEN}`;
    expect(sent).toEqual([
      ["POST", "http://server.test/api/player/pair", null, { pairingCode: "CODE" }],
      ["GET", "http://server.test/api/player/sync", bearer, undefined],
      ["POST", "http://server.test/api/player/heartbeat", bearer, { lowSpace: true }],
      ["POST", "http://server.test/api/player/events", bearer, { events: [event] }],
    ]);
  });

  it("follows no redirect with a license code or a Pi's key", async () => {
    const { fetch, client } = clientFor(() => json(200, {}));

    await client.enrol("CODE", "serial", null);
    await client.checkIn("key", {} as never);

    expect(fetch.mock.calls.map(([, init]) => init?.redirect)).toEqual(["error", "error"]);
  });

  it("reads only a 401 of type unauthorized as unpaired", async () => {
    const answer = async (body: unknown) => (await clientFor(() => json(401, body)).client.sync(TOKEN)).kind;

    expect(await answer({ type: "unauthorized" })).toBe("unpaired");
    expect(await answer({ type: "login_required" })).toBe("unreachable");
    expect(await answer(null)).toBe("unreachable");
  });

  it("reports a JSON 400, 404, 413 or 422 as rejected and nothing else", async () => {
    for (const status of [400, 404, 413, 422]) {
      const { client } = clientFor(() => json(status, { type: "problem" }));
      expect(await client.events(TOKEN, [event])).toEqual({ kind: "rejected", status });
      const page = clientFor(() => html(status)).client;
      expect(await page.events(TOKEN, [event])).toEqual({ kind: "unreachable" });
    }
    for (const status of [403, 429, 500, 503]) {
      const { client } = clientFor(() => json(status, { type: "problem" }));
      expect(await client.events(TOKEN, [event])).toEqual({ kind: "unreachable" });
    }
  });

  it("treats a JSON 200 of another shape as unreachable", async () => {
    const image = { id: "i1", mediaAssetId: "img1", kind: "IMAGE", durationSeconds: 5 };
    const bodies: unknown[] = [
      null,
      [],
      { status: "ok" },
      { ...idleSync, source: "other" },
      { ...idleSync, source: "playlist", playlist: { id: "p1" } },
      { ...idleSync, source: "playlist", playlist: { id: "p1", items: [image] } },
      { ...idleSync, source: "canvas", canvas: { id: "v1", panels: [{}] } },
    ];
    for (const body of bodies) {
      const { client } = clientFor(() => json(200, body));
      expect(await client.sync(TOKEN)).toEqual({ kind: "unreachable" });
      expect(await client.pair("CODE")).toEqual({ kind: "unreachable" });
      expect(await client.events(TOKEN, [event])).toEqual({ kind: "unreachable" });
    }
  });

  it("gives up on a request after 30 seconds", async () => {
    const abort = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(abort.signal);
    const fetch: typeof globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      });

    const result = createServerClient("http://server.test", fetch).sync(TOKEN);
    abort.abort();

    expect(await result).toEqual({ kind: "unreachable" });
    expect(timeout).toHaveBeenCalledWith(30_000);
  });
});
