// Requests to the LyneSign server. An answer counts only when it is one the
// server itself would give: a shop router or captive portal answers with pages
// of its own, sometimes with status 200 or 401, and must never unpair the device
// or pass for content.

import type { Heartbeat } from "../../src/lib/validation/heartbeat";
import type { AiredEvent, SyncResponse } from "../shared/protocol";

export type HeartbeatBody = Heartbeat;

export type ServerResult<T> =
  /** serverTime is the server's clock when it answered, in milliseconds since 1970. */
  | { kind: "ok"; data: T; serverTime?: number }
  | { kind: "unpaired" }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

export type PairResponse = {
  deviceToken: string;
  screenId: string;
  pollIntervalSeconds: number;
};

const TIMEOUT_MS = 30_000;
const REJECTED = [400, 404, 413, 422];
const SOURCES = ["campaign", "schedule", "canvas", "playlist", "none"];

export function createServerClient(serverUrl: string, fetchImpl: typeof fetch) {
  const base = serverUrl.trim().replace(/\/+$/, "");

  async function request<T>(
    path: string,
    opts: { token?: string; body?: unknown },
    isExpected: (body: unknown) => body is T,
  ): Promise<ServerResult<T>> {
    const headers: Record<string, string> = {};
    if (opts.token !== undefined) headers.authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";

    let status: number;
    let date: string | null;
    let body: unknown;
    try {
      const res = await fetchImpl(`${base}/api/player/${path}`, {
        method: opts.body === undefined ? "GET" : "POST",
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      date = res.headers.get("date");
      body = await res.json();
    } catch {
      // The error is not passed on: it can quote the authorization header.
      return { kind: "unreachable" };
    }

    if (status >= 200 && status < 300 && isExpected(body)) {
      const time = Date.parse(date ?? "");
      return { kind: "ok", data: body, serverTime: Number.isNaN(time) ? undefined : time };
    }
    if (status === 401 && isRecord(body) && body.type === "unauthorized") {
      return { kind: "unpaired" };
    }
    if (REJECTED.includes(status)) return { kind: "rejected", status };
    return { kind: "unreachable" };
  }

  return {
    pair: (code: string) => request("pair", { body: { pairingCode: code } }, isPairResponse),
    sync: (token: string) => request("sync", { token }, isSyncResponse),
    heartbeat: (token: string, body: HeartbeatBody): Promise<ServerResult<unknown>> =>
      request("heartbeat", { token, body }, isHeartbeatResponse),
    events: (token: string, batch: AiredEvent[]): Promise<ServerResult<unknown>> =>
      request("events", { token, body: { events: batch } }, isEventsResponse),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPairResponse(body: unknown): body is PairResponse {
  return (
    isRecord(body) &&
    typeof body.deviceToken === "string" &&
    body.deviceToken !== "" &&
    typeof body.screenId === "string" &&
    typeof body.pollIntervalSeconds === "number"
  );
}

/** Checks every field the agent reads, and lets the server add others. */
export function isSyncResponse(body: unknown): body is SyncResponse {
  return (
    isRecord(body) &&
    typeof body.screenId === "string" &&
    typeof body.pollIntervalSeconds === "number" &&
    SOURCES.includes(body.source as string) &&
    (body.campaign === null || hasId(body.campaign)) &&
    (body.schedule === null || hasId(body.schedule)) &&
    (body.playlist === null || isPlaylist(body.playlist)) &&
    (body.canvas === null || isCanvas(body.canvas))
  );
}

function isHeartbeatResponse(body: unknown): body is unknown {
  return isRecord(body) && body.ok === true;
}

function isEventsResponse(body: unknown): body is unknown {
  return isRecord(body) && typeof body.accepted === "number";
}

function hasId(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.id === "string";
}

function isPlaylist(value: unknown): boolean {
  return (
    hasId(value) &&
    Array.isArray(value.items) &&
    value.items.every(
      (item) =>
        hasId(item) &&
        typeof item.kind === "string" &&
        typeof item.durationSeconds === "number" &&
        isMedia(item),
    )
  );
}

function isCanvas(value: unknown): boolean {
  return (
    hasId(value) &&
    typeof value.width === "number" &&
    typeof value.height === "number" &&
    isRecord(value.background) &&
    Array.isArray(value.panels) &&
    value.panels.every(
      (panel) => hasId(panel) && Array.isArray(panel.frames) && panel.frames.every(isFrame),
    )
  );
}

function isFrame(value: unknown): boolean {
  return (
    hasId(value) &&
    typeof value.durationSeconds === "number" &&
    (value.kind !== "image" || isMedia(value.image)) &&
    (value.kind !== "video" || isMedia(value.video))
  );
}

function isMedia(value: unknown): boolean {
  return (
    isRecord(value) && typeof value.url === "string" && typeof value.mediaAssetId === "string"
  );
}
