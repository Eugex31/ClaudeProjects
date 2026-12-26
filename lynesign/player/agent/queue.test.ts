import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INGEST_LOOKBACK_DAYS } from "@/lib/validation/analytics";

import type { AiredEvent } from "../shared/protocol";
import { createQueue } from "./queue";

const NOW = new Date("2026-12-26T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-queue-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function event(id: string, airedAt: Date = NOW): AiredEvent {
  return {
    id,
    screenId: "screen",
    source: "playlist",
    airedAt: airedAt.toISOString(),
    durationSeconds: 10,
  };
}

// A send that records the ids of every batch and answers from a script.
function recorder(...answers: Array<"sent" | "retry" | "drop">) {
  const batches: string[][] = [];
  const send = async (batch: AiredEvent[]) => {
    batches.push(batch.map((e) => e.id));
    return answers.shift() ?? "sent";
  };
  return { batches, send };
}

async function addAll(queue: ReturnType<typeof createQueue>, ids: string[]) {
  for (const id of ids) await queue.add(event(id));
}

describe("createQueue", () => {
  it("sends in order in batches of segmentSize and deletes what was sent", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    // More than nine segments, so a text sort of the file names would be wrong.
    const ids = Array.from({ length: 23 }, (_, i) => `e${i}`);
    await addAll(queue, ids);
    const { batches, send } = recorder();

    await queue.flush(send, NOW);

    expect(batches.map((b) => b.length)).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1]);
    expect(batches.flat()).toEqual(ids);
    expect(await readdir(dir)).toEqual([]);
  });

  it("keeps events on retry and sends them next time", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    await addAll(queue, ["a", "b", "c"]);
    const first = recorder("retry");
    await queue.flush(first.send, NOW);
    const second = recorder();
    await queue.flush(second.send, NOW);

    expect(first.batches).toEqual([["a", "b"]]);
    expect(second.batches).toEqual([["a", "b"], ["c"]]);
  });

  it("keeps events when the send throws", async () => {
    const queue = createQueue(dir);
    await queue.add(event("a"));

    await expect(
      queue.flush(async () => {
        throw new Error("Socket closed.");
      }, NOW),
    ).rejects.toThrow("Socket closed.");

    const { batches, send } = recorder();
    await queue.flush(send, NOW);
    expect(batches).toEqual([["a"]]);
  });

  it("fills a whole batch while the server stays unreachable", async () => {
    const queue = createQueue(dir, { segmentSize: 3 });
    for (const id of ["a", "b", "c", "d"]) {
      await queue.add(event(id));
      await queue.flush(recorder("retry").send, NOW);
    }
    const { batches, send } = recorder();

    await queue.flush(send, NOW);

    expect(batches).toEqual([["a"], ["b", "c", "d"]]);
  });

  it("sends the later batches past a segment it cannot read, and reports the fault", async () => {
    // A directory with a segment's name fails to read with EISDIR.
    await mkdir(join(dir, "1.jsonl"));
    const queue = createQueue(dir);
    await queue.add(event("a"));
    const first = recorder("retry");
    const second = recorder();

    await expect(queue.flush(first.send, NOW)).rejects.toMatchObject({ code: "EISDIR" });
    await expect(queue.flush(second.send, NOW)).rejects.toMatchObject({ code: "EISDIR" });

    expect(first.batches).toEqual([["a"]]);
    expect(second.batches).toEqual([["a"]]);
    expect(await readdir(dir)).toEqual(["1.jsonl"]);
  });

  it("skips a line that is not a record and sends the later batches", async () => {
    await writeFile(join(dir, "1.jsonl"), "null\n");
    const queue = createQueue(dir);
    await queue.add(event("a"));
    const { batches, send } = recorder();

    await queue.flush(send, NOW);

    expect(batches).toEqual([["a"]]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("drops a rejected batch and still sends the following ones", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    await addAll(queue, ["a", "b", "c"]);
    const first = recorder("drop");
    await queue.flush(first.send, NOW);
    const second = recorder();
    await queue.flush(second.send, NOW);

    expect(first.batches).toEqual([["a", "b"], ["c"]]);
    expect(second.batches).toEqual([]);
  });

  it("discards events older than 30 days without sending them", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    const limit = NOW.getTime() - INGEST_LOOKBACK_DAYS * DAY_MS;
    await queue.add(event("old-1", new Date(limit - 1)));
    await queue.add(event("old-2", new Date(limit - DAY_MS)));
    await queue.add(event("at-limit", new Date(limit)));
    await queue.add(event("old-3", new Date(limit - 1)));
    const { batches, send } = recorder();

    await queue.flush(send, NOW);

    expect(batches).toEqual([["at-limit"]]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("deletes segments older than 30 days when it opens a new one", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
    await queue.add(event("expired-1", daysAgo(70)));
    await queue.add(event("expired-2", daysAgo(69)));
    await queue.add(event("expired-3", daysAgo(68)));
    await queue.add(event("expired-4", daysAgo(67)));
    await queue.add(event("expired-in-a-kept-segment", daysAgo(31)));
    await queue.add(event("kept", daysAgo(29)));

    await queue.add(event("now"));

    expect((await readdir(dir)).sort()).toEqual(["3.jsonl", "4.jsonl"]);
  });

  it("skips a torn last line", async () => {
    const queue = createQueue(dir);
    await queue.add(event("a"));
    const [segment] = await readdir(dir);
    await appendFile(join(dir, segment), '{"id":');

    // The power cut restarts the program, which then records more.
    const restarted = createQueue(dir);
    await restarted.add(event("b"));
    const { batches, send } = recorder();
    await restarted.flush(send, NOW);

    expect(batches.flat()).toEqual(["a", "b"]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("keeps events added while a flush is running", async () => {
    const queue = createQueue(dir);
    await queue.add(event("a"));
    const first: string[][] = [];
    await queue.flush(async (batch) => {
      first.push(batch.map((e) => e.id));
      await queue.add(event("b"));
      return "sent";
    }, NOW);
    const second = recorder();
    await queue.flush(second.send, NOW);

    expect(first).toEqual([["a"]]);
    expect(second.batches).toEqual([["b"]]);
  });

  it("survives a restart", async () => {
    await addAll(createQueue(dir, { segmentSize: 2 }), ["a", "b", "c"]);
    const restarted = createQueue(dir, { segmentSize: 2 });
    await restarted.add(event("d"));
    const { batches, send } = recorder();

    await restarted.flush(send, NOW);

    expect(batches).toEqual([["a", "b"], ["c"], ["d"]]);
  });

  it("forgets everything on clear", async () => {
    const queue = createQueue(dir, { segmentSize: 2 });
    await addAll(queue, ["a", "b", "c"]);

    await queue.clear();
    await queue.add(event("d"));
    const { batches, send } = recorder();
    await queue.flush(send, NOW);

    expect(batches).toEqual([["d"]]);
  });

  it("keeps an event added after a clear that happened during a flush", async () => {
    await addAll(createQueue(dir, { segmentSize: 1 }), ["a", "b"]);
    const queue = createQueue(dir, { segmentSize: 1 });

    await queue.flush(async () => {
      await queue.clear();
      await queue.add(event("c"));
      return "sent";
    }, NOW);
    const { batches, send } = recorder();
    await queue.flush(send, NOW);

    expect(batches).toEqual([["c"]]);
  });
});
