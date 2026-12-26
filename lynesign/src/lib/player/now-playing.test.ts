import { describe, it, expect } from "vitest";

import { nowPlayingLabel } from "@/lib/player/now-playing";

const names = {
  campaigns: new Map([["c", "Summer"]]),
  rules: new Map([["r", "Mornings"]]),
  canvases: new Map([["v", "Lobby"]]),
  playlists: new Map([["p", "Loop"]]),
};

describe("nowPlayingLabel", () => {
  it("names a campaign", () => {
    expect(nowPlayingLabel({ source: "campaign", campaignId: "c", playlistId: "p" }, names)).toBe("Campaign: Summer");
  });

  it("names a schedule rule", () => {
    expect(nowPlayingLabel({ source: "schedule", scheduleRuleId: "r", playlistId: "p" }, names)).toBe("Schedule: Mornings");
  });

  it("names a canvas", () => {
    expect(nowPlayingLabel({ source: "canvas", canvasId: "v" }, names)).toBe("Canvas: Lobby");
  });

  it("names a playlist", () => {
    expect(nowPlayingLabel({ source: "playlist", playlistId: "p" }, names)).toBe("Playlist: Loop");
  });

  it("says Nothing for source none", () => {
    expect(nowPlayingLabel({ source: "none" }, names)).toBe("Nothing");
  });

  it("returns null when nothing was reported", () => {
    expect(nowPlayingLabel(null, names)).toBeNull();
  });

  it("says Deleted content for an id that no longer resolves", () => {
    expect(nowPlayingLabel({ source: "canvas", canvasId: "gone" }, names)).toBe("Deleted content");
  });

  it("prefers campaign over rule, rule over canvas and canvas over playlist", () => {
    const all = { campaignId: "c", scheduleRuleId: "r", canvasId: "v", playlistId: "p" };
    expect(nowPlayingLabel({ source: "schedule", ...all }, names)).toBe("Campaign: Summer");
    expect(nowPlayingLabel({ source: "schedule", ...all, campaignId: null }, names)).toBe("Schedule: Mornings");
    expect(
      nowPlayingLabel({ source: "canvas", ...all, campaignId: null, scheduleRuleId: null }, names),
    ).toBe("Canvas: Lobby");
  });
});
