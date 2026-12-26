// JSON files on the card. The Pi can lose power at any moment, so a value is
// written beside its file, flushed to the card and then renamed over it: a
// reader sees the old value or the new one, never half of one.

import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";

/** Returns a runner that starts each task only after the one before it ends. */
export function createLock(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>) => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
}

/** Reads a text file, or returns null when there is none. */
export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Writes to a file and returns only once the data is on the card. */
export async function writeDurably(path: string, data: string, flags: "w" | "a"): Promise<void> {
  const handle = await open(path, flags);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function createStore(dir: string) {
  // One change at a time, because writes to a name share its temporary file.
  const exclusive = createLock();

  return {
    async readJson<T>(name: string): Promise<T | null> {
      const text = await readText(join(dir, name));
      if (text === null) return null;
      try {
        return JSON.parse(text) as T;
      } catch {
        return null;
      }
    },

    writeJson(name: string, value: unknown): Promise<void> {
      return exclusive(async () => {
        const path = join(dir, name);
        await mkdir(dir, { recursive: true });
        await writeDurably(`${path}.tmp`, JSON.stringify(value), "w");
        await rename(`${path}.tmp`, path);
      });
    },

    remove(name: string): Promise<void> {
      return exclusive(() => rm(join(dir, name), { force: true }));
    },
  };
}
