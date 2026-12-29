import { mkdtemp, open, readdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMediaCache } from "./media";

const RESERVE = 200 * 1024 * 1024;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-media-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** A media response whose declared length may differ from what it delivers. */
function media(
  body: string | ReadableStream<Uint8Array>,
  opts: { length?: number; type?: string; status?: number } = {},
): Response {
  const length = opts.length ?? (typeof body === "string" ? body.length : undefined);
  const headers: Record<string, string> = { "content-type": opts.type ?? "image/png" };
  if (length !== undefined) headers["content-length"] = String(length);
  return new Response(body, { status: opts.status ?? 200, headers });
}

function cacheFor(
  respond: (url: string) => Response,
  freeBytes: () => Promise<number> = async () => RESERVE * 10,
) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => respond(String(input)));
  return { fetch, cache: createMediaCache(dir, { fetch, freeBytes }) };
}

const asset = (id: string, url = `http://files.test/${id}?sig=1`) => ({ id, url });

describe("createMediaCache", () => {
  it("downloads once and reuses the file when the signed url changes", async () => {
    const { fetch, cache } = cacheFor(() => media("picture", { type: "image/jpeg" }));

    const first = await cache.ensure([asset("a1", "http://files.test/a1?sig=1")]);
    const second = await cache.ensure([asset("a1", "http://files.test/a1?sig=2")]);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(first.saved).toEqual(new Set(["a1"]));
    expect(second.saved).toEqual(new Set(["a1"]));
    const file = await cache.open("a1");
    expect(file).toEqual({ path: join(dir, "a1"), size: 7, contentType: "image/jpeg" });
    expect(await readFile(file!.path, "utf8")).toBe("picture");
  });

  it("never exposes a short body", async () => {
    const { cache } = cacheFor(() => media("x".repeat(40), { length: 100 }));

    const result = await cache.ensure([asset("a1")]);

    expect(result.pending).toEqual(new Set(["a1"]));
    expect(result.saved.size).toBe(0);
    expect(await cache.open("a1")).toBeNull();
    expect(await readdir(dir)).toEqual([]);
  });

  it("never exposes a body whose connection drops", async () => {
    const dropped = () => {
      let sent = false;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) controller.error(new TypeError("terminated"));
          else controller.enqueue(new Uint8Array(40));
          sent = true;
        },
      });
    };
    const { cache } = cacheFor(() => media(dropped(), { length: 100 }));

    const result = await cache.ensure([asset("a1")]);

    expect(result.pending).toEqual(new Set(["a1"]));
    expect(await readdir(dir)).toEqual([]);
  });

  it("does not save a web page or a body of unknown length as media", async () => {
    const { cache } = cacheFor((url) =>
      url.includes("portal")
        ? media("<html>Sign in</html>", { type: "text/html; charset=utf-8" })
        : media(new Response("picture").body!),
    );

    const result = await cache.ensure([asset("portal"), asset("unsized")]);

    expect(result.pending).toEqual(new Set(["portal", "unsized"]));
    expect(await readdir(dir)).toEqual([]);
  });

  it("downloads again when the saved file is not the size it was", async () => {
    const { fetch, cache } = cacheFor(() => media("picture"));
    await cache.ensure([asset("a1")]);
    await truncate(join(dir, "a1"), 0);

    expect(await cache.open("a1")).toBeNull();
    const result = await cache.ensure([asset("a1")]);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.saved).toEqual(new Set(["a1"]));
    expect(await readFile(join(dir, "a1"), "utf8")).toBe("picture");
  });

  it("marks 404 and 403 as unavailable", async () => {
    const { cache } = cacheFor((url) =>
      media("<Error/>", { type: "application/xml", status: url.includes("gone") ? 404 : 403 }),
    );

    const result = await cache.ensure([asset("gone"), asset("denied")]);

    expect(result.unavailable).toEqual(new Set(["gone", "denied"]));
    expect(result.pending.size).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  it("marks a network error and a 500 as pending", async () => {
    const { cache } = cacheFor((url) => {
      if (url.includes("offline")) throw new TypeError("fetch failed");
      return media("oops", { status: 500 });
    });

    const result = await cache.ensure([asset("offline"), asset("broken")]);

    expect(result.pending).toEqual(new Set(["offline", "broken"]));
    expect(result.unavailable.size).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  it("reports low space and leaves no partial file", async () => {
    // Room for the reserve and six bytes more.
    const { cache } = cacheFor(
      (url) => media(url.includes("big") ? "seven!!" : "six..."),
      async () => RESERVE + 6,
    );

    const result = await cache.ensure([asset("big"), asset("small")]);

    expect(result.lowSpace).toBe(true);
    expect(result.saved).toEqual(new Set(["small"]));
    expect(result.pending.size).toBe(0);
    expect(result.unavailable.size).toBe(0);
    expect((await readdir(dir)).sort()).toEqual(["small", "small.json"]);
  });

  it("reports low space when the card fills during a download", async () => {
    const probe = await open(join(dir, "probe"), "w");
    await probe.close();
    await rm(join(dir, "probe"));
    vi.spyOn(Object.getPrototypeOf(probe), "writeFile").mockRejectedValueOnce(
      Object.assign(new Error("no space left on device"), { code: "ENOSPC" }),
    );
    const { cache } = cacheFor(() => media("picture"));

    const result = await cache.ensure([asset("a1")]);

    expect(result.lowSpace).toBe(true);
    expect(result.saved.size).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  it("prune deletes unreferenced and leftover partial files", async () => {
    const { cache } = cacheFor(() => media("picture"));
    await cache.ensure([asset("keep"), asset("drop")]);
    await writeFile(join(dir, "keep.part"), "half");
    await writeFile(join(dir, "drop.json.tmp"), "{");
    await writeFile(join(dir, "cut.part"), "half");

    await cache.prune(new Set(["keep"]));

    expect((await readdir(dir)).sort()).toEqual(["keep", "keep.json"]);
    expect(await cache.open("drop")).toBeNull();
  });

  it("prune waits for a download in progress", async () => {
    const { cache } = cacheFor(() => media("picture"));

    const [result] = await Promise.all([cache.ensure([asset("a1")]), cache.prune(new Set())]);

    expect(result.saved).toEqual(new Set(["a1"]));
    expect(await readdir(dir)).toEqual([]);
  });

  it("never holds content back for a download on the side, nor deletes it halfway", async () => {
    let finish = () => {};
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(40));
        finish = () => {
          controller.enqueue(new Uint8Array(60));
          controller.close();
        };
      },
    });
    const { cache } = cacheFor((url) =>
      url.includes("logo") ? media(slow, { length: 100 }) : media("picture"),
    );
    const logo = cache.ensureAside([asset("logo")]);
    await vi.waitFor(async () => expect(await readdir(dir)).toContain("logo.part"));

    expect((await cache.ensure([asset("a1")])).saved).toEqual(new Set(["a1"]));
    await cache.prune(new Set());
    expect(await readdir(dir)).toEqual(["logo.part"]);

    finish();
    expect((await logo).saved).toEqual(new Set(["logo"]));
    expect(await cache.open("logo")).not.toBeNull();
  });

  it("prune ignores a cache that was never written", async () => {
    const cache = createMediaCache(join(dir, "none"), { fetch, freeBytes: async () => 0 });

    await expect(cache.prune(new Set())).resolves.toBeUndefined();
  });

  it("logs a failed download once, with its storage host and no signature", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let answer = (): Response => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    };
    const { cache } = cacheFor(() => answer());
    const url = "http://localhost:9000/bucket/a1?X-Amz-Signature=secret";
    const lines = () => logged.mock.calls.map(String);

    await cache.ensure([asset("a1", url)]);
    await cache.ensure([asset("a1", url)]);

    expect(lines()).toEqual([
      "Media a1 from localhost:9000 was not downloaded: no connection (ECONNREFUSED).",
    ]);

    answer = () => media("no", { status: 403 });
    await cache.ensure([asset("a1", url)]);
    await cache.ensure([asset("a1", url)]);
    expect(lines().slice(1)).toEqual([
      "Media a1 from localhost:9000 was not downloaded: it answered with status 403.",
    ]);

    answer = () => media("picture");
    await cache.ensure([asset("a1", url)]);
    await cache.prune(new Set());
    answer = () => media("no", { status: 403 });
    await cache.ensure([asset("a1", url)]);
    expect(lines()).toHaveLength(3);
    expect(lines().join()).not.toContain("secret");
  });

  it("says why each kind of download was not saved", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const answers: Record<string, () => Response> = {
      portal: () => media("<html>", { type: "text/html" }),
      nolength: () => media(new ReadableStream({ start: (c) => c.close() })),
      short: () => media("x".repeat(40), { length: 100 }),
      huge: () => media("x", { length: RESERVE * 20 }),
    };
    const { cache } = cacheFor((url) => answers[new URL(url).pathname.slice(1)]());

    await cache.ensure(Object.keys(answers).map((id) => asset(id)));

    const reason = (id: string) =>
      logged.mock.calls.map(String).find((line) => line.startsWith(`Media ${id} `));
    expect(reason("portal")).toContain("a web page came back instead of a media file.");
    expect(reason("nolength")).toContain("the answer did not say how large the file is.");
    expect(reason("short")).toContain("the download was cut short.");
    expect(reason("huge")).toContain("there is not enough free space on the card.");
  });

  it("rejects ids that are not plain cuid characters", async () => {
    const { fetch, cache } = cacheFor(() => media("picture"));

    for (const id of ["../x", "a/b", "a.json", ""]) {
      await expect(cache.ensure([asset("a1"), asset(id)])).rejects.toThrow("Invalid media id");
      expect(await cache.open(id)).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
