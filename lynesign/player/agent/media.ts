// Media files on the card, named by media asset id. A download is written to
// <id>.part and renamed to <id> only once it is whole, so a file under its final
// name is safe to play. <id>.json keeps its content type and size.

import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { createLock, createStore } from "./store";

const DEFAULT_RESERVE_BYTES = 200 * 1024 * 1024;
// Ids come from the server and become file names.
export const MEDIA_ID = /^[a-z0-9]+$/;

type Outcome = "saved" | "unavailable" | "pending" | "lowSpace";
type FileInfo = { contentType: string; size: number };

export function createMediaCache(
  dir: string,
  deps: {
    fetch: typeof fetch;
    freeBytes: () => Promise<number>;
    reserveBytes?: number;
  },
) {
  const reserve = deps.reserveBytes ?? DEFAULT_RESERVE_BYTES;
  const store = createStore(dir);
  // A prune must not delete the file a download is writing. Reading a file does
  // not wait, so playback carries on during a long download.
  const exclusive = createLock();
  // Downloads on the side take turns of their own, so that a slow one never holds
  // back the content. A prune does not wait for them: it passes over their files.
  const aside = createLock();
  const writingAside = new Set<string>();
  // Why each file could not be downloaded, as last logged: a retry that fails
  // the same way says nothing.
  const failures = new Map<string, string>();

  /** Logs a download that failed. The link itself is signed and is never logged. */
  function failed<T extends Outcome>(id: string, url: string, outcome: T, reason: string): T {
    if (failures.get(id) !== reason) {
      failures.set(id, reason);
      console.error(`Media ${id} from ${hostOf(url)} was not downloaded: ${reason}.`);
    }
    return outcome;
  }

  function pathOf(id: string): string {
    if (!MEDIA_ID.test(id)) throw new Error(`Invalid media id ${JSON.stringify(id)}.`);
    return join(dir, id);
  }

  async function openFile(id: string) {
    // A name that is not an id names no file.
    if (!MEDIA_ID.test(id)) return null;
    const path = pathOf(id);
    const info = await store.readJson<FileInfo>(`${id}.json`);
    if (info === null || (await sizeOf(path)) !== info.size) return null;
    return { path, size: info.size, contentType: info.contentType };
  }

  async function download(id: string, url: string): Promise<Outcome> {
    const noSpace = "there is not enough free space on the card";
    let res: Response;
    try {
      res = await deps.fetch(url);
    } catch (err) {
      return failed(id, url, "pending", connectionFailure(err));
    }

    const part = `${pathOf(id)}.part`;
    try {
      const answered = `it answered with status ${res.status}`;
      if (res.status >= 400 && res.status < 500) return failed(id, url, "unavailable", answered);
      if (res.status !== 200) return failed(id, url, "pending", answered);

      const contentType = res.headers.get("content-type") ?? "application/octet-stream";
      const size = Number(res.headers.get("content-length"));
      // A captive portal answers 200 with a page of its own, and media is never
      // text. Without a length there is no telling whether the body is whole.
      if (contentType.startsWith("text/")) {
        return failed(id, url, "pending", "a web page came back instead of a media file");
      }
      if (!res.body || !(size > 0)) {
        return failed(id, url, "pending", "the answer did not say how large the file is");
      }
      if (size + reserve > (await deps.freeBytes())) return failed(id, url, "lowSpace", noSpace);

      if (!(await writeBody(res.body, part, size))) {
        return failed(id, url, "pending", "the download was cut short");
      }
      await store.writeJson(`${id}.json`, { contentType, size } satisfies FileInfo);
      await rename(part, pathOf(id));
      return "saved";
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOSPC") {
        return failed(id, url, "lowSpace", noSpace);
      }
      throw err;
    } finally {
      // Frees the connection when the body was not read to its end.
      await res.body?.cancel().catch(() => {});
      await rm(part, { force: true });
    }
  }

  async function fetchAll(assets: { id: string; url: string }[]) {
    const urls = new Map(assets.map((asset) => [asset.id, asset.url]));
    for (const id of urls.keys()) pathOf(id);

    const result = {
      saved: new Set<string>(),
      unavailable: new Set<string>(),
      pending: new Set<string>(),
      lowSpace: false,
    };
    await mkdir(dir, { recursive: true });
    for (const [id, url] of urls) {
      const outcome = (await openFile(id)) ? "saved" : await download(id, url);
      if (outcome === "saved") failures.delete(id);
      if (outcome === "lowSpace") result.lowSpace = true;
      else result[outcome].add(id);
    }
    return result;
  }

  return {
    ensure(assets: { id: string; url: string }[]) {
      return exclusive(() => fetchAll(assets));
    },

    /** For small files that the content does not wait for. */
    ensureAside(assets: { id: string; url: string }[]) {
      return aside(async () => {
        for (const { id } of assets) writingAside.add(id);
        try {
          return await fetchAll(assets);
        } finally {
          writingAside.clear();
        }
      });
    },

    /** Deletes every file but those of the ids to keep, partial files included. */
    prune(keep: Set<string>): Promise<void> {
      return exclusive(async () => {
        for (const id of failures.keys()) if (!keep.has(id)) failures.delete(id);
        let names: string[];
        try {
          names = await readdir(dir);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
          throw err;
        }
        const wanted = new Set([...keep].flatMap((id) => [id, `${id}.json`]));
        for (const name of names) {
          // A file's name starts with its id.
          if (wanted.has(name) || writingAside.has(name.split(".", 1)[0])) continue;
          await rm(join(dir, name), { force: true });
        }
      });
    },

    /** A complete file, or null when there is none to play. */
    open: openFile,
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "an invalid address";
  }
}

/** Only the error code: a message can quote the signed link. */
function connectionFailure(err: unknown): string {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" ? `no connection (${code})` : "no connection";
}

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Writes a body to a file and returns once it is on the card. False when the
 * connection failed or the body is not the expected size.
 */
async function writeBody(
  body: ReadableStream<Uint8Array>,
  path: string,
  size: number,
): Promise<boolean> {
  const handle = await open(path, "w");
  const reader = body.getReader();
  let received = 0;
  try {
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        return false;
      }
      if (chunk.done) break;
      await handle.writeFile(chunk.value);
      received += chunk.value.byteLength;
    }
    if (received !== size) return false;
    await handle.sync();
    return true;
  } finally {
    reader.releaseLock();
    await handle.close();
  }
}
