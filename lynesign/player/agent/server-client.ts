// Requests to the LyneSign server. An answer counts only when it is one the
// server itself would give: a shop router or captive portal answers with pages
// of its own, sometimes with status 200 or 401, and must never unpair the device
// or pass for content.

import type { BreakPlan } from "../../src/lib/breaks/types";
import type { CheckInReply, DeviceReport, EnrolReply } from "../../src/lib/devices/types";
import type { NetworkPlan } from "../../src/lib/network/types";
import type { TriviaPlan } from "../../src/lib/trivia/types";
import { zonedNow } from "../../src/lib/player/schedule";
import type { Heartbeat } from "../../src/lib/validation/heartbeat";
import type { AiredEvent, SyncResponse } from "../shared/protocol";
import { MEDIA_ID } from "./media";

export type HeartbeatBody = Heartbeat;

export type ServerResult<T> =
  /** serverTime is the server's clock when it answered, in milliseconds since 1970. */
  | { kind: "ok"; data: T; serverTime?: number }
  | { kind: "unpaired" }
  | { kind: "rejected"; status: number }
  /** `limited`: the server answered that there were too many tries. */
  | { kind: "unreachable"; limited?: true };

export type PairResponse = {
  deviceToken: string;
  screenId: string;
  pollIntervalSeconds: number;
};

const TIMEOUT_MS = 30_000;
const REJECTED = [400, 404, 413, 422];
const SOURCES = ["campaign", "schedule", "canvas", "playlist", "none"];
/** Longer than any break the server can ask for. More than this is a fault. */
const MAX_BREAK_SECONDS = 600;
/** The form of id the server accepts in a play record. */
const RECORD_ID = /^c[a-z0-9]{8,}$/i;

/** What a pairing or enrolment says when the server will take no more for now. */
export const TOO_MANY_TRIES = "Too many tries. Wait 15 minutes and try again.";

export function createServerClient(serverUrl: string, fetchImpl: typeof fetch) {
  const base = serverUrl.trim().replace(/\/+$/, "");

  async function request<T>(
    path: string,
    opts: { token?: string; body?: unknown; redirect?: "error" },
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
        redirect: opts.redirect,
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
    if (status === 429 && isRecord(body) && body.type === "too_many_tries") {
      return { kind: "unreachable", limited: true };
    }
    return { kind: "unreachable" };
  }

  return {
    pair: (code: string) => request("pair", { body: { pairingCode: code } }, isPairResponse),
    // A redirect would carry the license code or the Pi's key to wherever it points.
    enrol: (code: string, serial: string, screenToken: string | null) =>
      request(
        "enroll",
        { body: { code, serial, screenToken }, redirect: "error" },
        isEnrolReply,
      ),
    /** `key` is the Pi's own, not a screen's token. */
    checkIn: (key: string, report: DeviceReport) =>
      request("checkin", { token: key, body: report, redirect: "error" }, isCheckInReply),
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

function isEnrolReply(body: unknown): body is EnrolReply {
  return isRecord(body) && typeof body.deviceKey === "string" && body.deviceKey !== "";
}

/**
 * Checks every field the agent acts on. A command it does not know is let
 * through and ignored.
 */
function isCheckInReply(body: unknown): body is CheckInReply {
  if (!isRecord(body) || body.ok !== true || !isRecord(body.screen)) return false;
  const { screen, timeZone, command } = body;
  return (
    (screen.kind === "keep" ||
      screen.kind === "none" ||
      (screen.kind === "use" && isPairResponse(screen))) &&
    (timeZone === null || typeof timeZone === "string") &&
    (command === null || typeof command === "string")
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

/**
 * Whether the breaks of a sync answer can be shown and recorded. Checks every
 * field the player reads.
 */
export function isBreakPlan(value: unknown): value is BreakPlan {
  return (
    isRecord(value) &&
    typeof value.everySeconds === "number" &&
    value.everySeconds >= 1 &&
    typeof value.seconds === "number" &&
    value.seconds >= 1 &&
    value.seconds <= MAX_BREAK_SECONDS &&
    isWeatherCard(value.card) &&
    Array.isArray(value.sponsors) &&
    value.sponsors.every(isSponsor)
  );
}

/**
 * Whether the trivia of a sync answer can be shown and recorded. Checks every
 * field the player reads.
 */
export function isTriviaPlan(value: unknown): value is TriviaPlan {
  return (
    isRecord(value) &&
    isZone(value.timeZone) &&
    typeof value.everySeconds === "number" &&
    value.everySeconds >= 1 &&
    typeof value.seconds === "number" &&
    value.seconds >= 1 &&
    value.seconds <= MAX_BREAK_SECONDS &&
    Array.isArray(value.questions) &&
    value.questions.every(isQuestion) &&
    Array.isArray(value.sponsors) &&
    value.sponsors.every(
      (sponsor) =>
        isSponsor(sponsor) && /^\d{4}-\d{2}-\d{2}$/.test(String((sponsor as { lastDay?: unknown }).lastDay)),
    )
  );
}

function isQuestion(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.answers)) return false;
  const { id, question, answers, correct } = value;
  return (
    typeof id === "string" &&
    typeof question === "string" &&
    answers.length === 4 &&
    answers.every((answer) => typeof answer === "string") &&
    Number.isInteger(correct) &&
    (correct as number) >= 0 &&
    (correct as number) < 4
  );
}

/**
 * Whether the network campaigns of a sync answer can be shown and recorded.
 * Checks every field the player reads.
 */
export function isNetworkPlan(value: unknown): value is NetworkPlan {
  return (
    isRecord(value) &&
    isZone(value.timeZone) &&
    typeof value.everySeconds === "number" &&
    value.everySeconds >= 1 &&
    typeof value.seconds === "number" &&
    value.seconds >= 1 &&
    value.seconds <= MAX_BREAK_SECONDS &&
    Array.isArray(value.ads) &&
    value.ads.every(isAd)
  );
}

function isZone(value: unknown): boolean {
  if (typeof value !== "string" || value === "") return false;
  try {
    zonedNow(new Date(), value);
    return true;
  } catch {
    return false;
  }
}

function isAd(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.media)) return false;
  const { mediaId, url } = value.media;
  return (
    typeof value.id === "string" &&
    RECORD_ID.test(value.id) &&
    (value.kind === "IMAGE" || value.kind === "VIDEO") &&
    typeof value.lastDay === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.lastDay) &&
    typeof value.everySeconds === "number" &&
    value.everySeconds >= 1 &&
    typeof mediaId === "string" &&
    MEDIA_ID.test(mediaId) &&
    typeof url === "string"
  );
}

function isWeatherCard(value: unknown): boolean {
  const degrees = (n: unknown) => n === null || typeof n === "number";
  return (
    isRecord(value) &&
    typeof value.place === "string" &&
    (value.unit === "F" || value.unit === "C") &&
    isTime(value.fetchedAt) &&
    Array.isArray(value.hours) &&
    value.hours.every(
      (hour) =>
        isRecord(hour) &&
        isTime(hour.at) &&
        typeof hour.date === "string" &&
        typeof hour.label === "string" &&
        typeof hour.temperature === "number" &&
        typeof hour.condition === "string" &&
        typeof hour.icon === "string",
    ) &&
    Array.isArray(value.days) &&
    value.days.every(
      (day) =>
        isRecord(day) &&
        typeof day.date === "string" &&
        typeof day.label === "string" &&
        degrees(day.high) &&
        degrees(day.low) &&
        typeof day.icon === "string",
    )
  );
}

function isTime(value: unknown): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isSponsor(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.logo)) return false;
  const { mediaId, url } = value.logo;
  return (
    typeof value.id === "string" &&
    // A record with another kind of id would have its whole batch refused.
    RECORD_ID.test(value.id) &&
    typeof mediaId === "string" &&
    MEDIA_ID.test(mediaId) &&
    typeof url === "string"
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
