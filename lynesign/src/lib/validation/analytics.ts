import { z } from "zod";

/**
 * Input schemas and time helpers for playback event ingestion. Players POST
 * batches of airing records to report what was actually played on screen.
 * Each batch is safe-parsed as a front gate: it rejects malformed event data,
 * invalid sources, out-of-range durations, and non-ISO datetimes before any of
 * that reaches the database. The ingest window enforces a 30 day lookback, so a
 * player that was offline can send its backlog, and a 1 hour lookahead tolerance
 * to account for clock skew.
 */

export const INGEST_LOOKBACK_DAYS = 30;

const eventId = z.string().min(1).max(64);
const screenId = z.string().cuid();
const contentId = z.string().cuid().nullish();
// A "break" record is a break that showed a sponsor: it names the sponsor and no
// content. A "network" record is a showing of a network campaign: it names that
// (`adId`) and no content.
const eventSource = z.enum(["playlist", "campaign", "schedule", "canvas", "break", "network"]);
const isoDateTime = z.string().datetime();
const duration = z.number().int().min(0).max(86400);

export const playbackEventSchema = z.object({
  id: eventId,
  screenId,
  mediaAssetId: contentId,
  playlistId: contentId,
  campaignId: contentId,
  scheduleRuleId: contentId,
  canvasId: contentId,
  sponsorId: contentId,
  adId: contentId,
  source: eventSource,
  airedAt: isoDateTime,
  durationSeconds: duration,
});

export const playbackBatchSchema = z.object({
  events: z.array(playbackEventSchema).min(1).max(500),
});

/**
 * Check if an airedAt timestamp is within the ingest window. Both bounds are
 * inclusive: exactly INGEST_LOOKBACK_DAYS old passes, exactly 1 hour in the
 * future passes. Returns true iff airedAt >= now - INGEST_LOOKBACK_DAYS AND
 * airedAt <= now + 1 hour.
 */
export function withinIngestWindow(airedAt: Date, now: Date): boolean {
  const lookbackMs = INGEST_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
  const oneHourMs = 60 * 60 * 1000;

  const airedTime = airedAt.getTime();
  const nowTime = now.getTime();

  return airedTime >= nowTime - lookbackMs && airedTime <= nowTime + oneHourMs;
}

export type PlaybackEventInput = z.infer<typeof playbackEventSchema>;
