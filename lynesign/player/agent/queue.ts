// Play records waiting to be sent, kept on the card as numbered files with one
// JSON event per line. One file is one batch.

import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { AiredEvent } from "../shared/protocol";
import { createLock, readText, writeDurably } from "./store";

/**
 * What became of a batch. "drop" deletes records, so it is only for a batch the
 * server rejected with 400, 413 or 422. Any other failure, 404 included, is
 * "retry": a wrong or half deployed server must not erase them.
 */
export type SendOutcome = "sent" | "retry" | "drop";

/** A record on the card. `clock` places it on the monotonic clock of the run that made it. */
export type QueuedEvent = AiredEvent & { clock?: { run: string; at: number } };

// Matches the server's ingest window (INGEST_LOOKBACK_DAYS).
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SEGMENT_NAME = /^(\d+)\.jsonl$/;

export function createQueue(dir: string, opts: { segmentSize?: number } = {}) {
  const segmentSize = opts.segmentSize ?? 500;
  const exclusive = createLock();
  const pathOf = (id: number) => join(dir, `${id}.jsonl`);

  // The segment this run is appending to. A restart never reopens one, so a new
  // record cannot be joined onto a line that a power cut left half written.
  let current: { id: number; count: number } | null = null;
  // Never goes down, so a flush in progress cannot mistake a new segment for one
  // it listed before a clear.
  let lastId = 0;

  /** Segment ids on the card, oldest first. */
  async function segmentIds(): Promise<number[]> {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      names = [];
    }
    const ids = names
      .flatMap((name) => {
        const match = SEGMENT_NAME.exec(name);
        return match ? [Number(match[1])] : [];
      })
      .sort((a, b) => a - b);
    lastId = Math.max(lastId, ids.at(-1) ?? 0);
    return ids;
  }

  /**
   * Deletes the oldest segments that hold nothing young enough to send. A flush
   * drops those too, but runs only while the server answers, so without this a
   * screen that is offline for long would fill its card.
   */
  async function expire(ids: number[], cutoff: number): Promise<void> {
    for (const id of ids) {
      try {
        const records = parseLines((await readText(pathOf(id))) ?? "");
        if (records.some((record) => Date.parse(record.airedAt) >= cutoff)) return;
        await rm(pathOf(id), { force: true });
      } catch {
        // Left for a flush to report. It must not stop the new record.
      }
    }
  }

  return {
    add(event: QueuedEvent): Promise<void> {
      return exclusive(async () => {
        if (current === null || current.count >= segmentSize) {
          await mkdir(dir, { recursive: true });
          await expire(await segmentIds(), Date.parse(event.airedAt) - MAX_AGE_MS);
          current = { id: ++lastId, count: 0 };
        }
        try {
          await writeDurably(pathOf(current.id), `${JSON.stringify(event)}\n`, "a");
        } catch (err) {
          // The line may be half written, so leave this segment alone.
          current = null;
          throw err;
        }
        current.count += 1;
      });
    },

    /**
     * Sends the oldest batches first and stops at the first "retry". A segment
     * that cannot be read is left in place and passed over, so it cannot hold
     * back newer records, and the first such error is thrown at the end.
     * `restamp` turns a record into what is sent, before its age is judged.
     */
    async flush(
      send: (batch: AiredEvent[]) => Promise<SendOutcome>,
      now: Date,
      restamp: (record: QueuedEvent) => AiredEvent = (record) => record,
    ): Promise<void> {
      const cutoff = now.getTime() - MAX_AGE_MS;
      const readErrors: unknown[] = [];

      for (const id of await exclusive(segmentIds)) {
        let text: string | null;
        try {
          text = await exclusive(() => {
            // Seal only the segment about to be sent. While older ones are
            // stuck, the open one keeps filling up to a whole batch.
            if (current?.id === id) current = null;
            return readText(pathOf(id));
          });
        } catch (err) {
          readErrors.push(err);
          continue;
        }

        const batch = parseLines(text ?? "")
          .map(restamp)
          .filter((event) => Date.parse(event.airedAt) >= cutoff);
        if (batch.length > 0 && (await send(batch)) === "retry") break;
        await rm(pathOf(id), { force: true });
      }

      if (readErrors.length > 0) throw readErrors[0];
    },

    clear(): Promise<void> {
      return exclusive(async () => {
        current = null;
        for (const id of await segmentIds()) await rm(pathOf(id), { force: true });
      });
    },
  };
}

/** Parses the records and skips blank, half written or damaged lines. */
function parseLines(text: string): QueuedEvent[] {
  return text.split("\n").flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line);
      return typeof value === "object" && value !== null ? [value as QueuedEvent] : [];
    } catch {
      return [];
    }
  });
}
