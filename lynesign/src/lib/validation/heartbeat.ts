import { z } from "zod";

/**
 * Input schema for the optional heartbeat body. Players report what is on screen
 * as ids only; unknown keys are stripped, so nothing else a device sends is
 * stored.
 */

const contentId = z.string().min(1).max(64).nullish();

export const nowPlayingSchema = z.object({
  source: z.enum(["playlist", "campaign", "schedule", "canvas", "none"]),
  playlistId: contentId,
  canvasId: contentId,
  campaignId: contentId,
  scheduleRuleId: contentId,
});

export const heartbeatSchema = z.object({
  nowPlaying: nowPlayingSchema.optional(),
  lowSpace: z.boolean().optional(),
  asleep: z.boolean().optional(),
});

export type NowPlaying = z.infer<typeof nowPlayingSchema>;
export type Heartbeat = z.infer<typeof heartbeatSchema>;
