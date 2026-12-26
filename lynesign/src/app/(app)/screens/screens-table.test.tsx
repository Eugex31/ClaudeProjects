import { render } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { ScreensTable, type ScreenTableRow } from "@/app/(app)/screens/screens-table";

// The row dialogs pull in the "use server" module; the table only needs its shape.
vi.mock("@/app/(app)/screens/actions", () => ({
  setScreenContentSource: vi.fn(async () => ({ ok: true })),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function row(overrides: Partial<ScreenTableRow>): ScreenTableRow {
  return {
    id: "s1",
    name: "Wall",
    locationName: "HQ",
    status: "ONLINE",
    lastSeen: "1 minute ago",
    playlistId: null,
    canvasId: null,
    playlistName: null,
    canvasName: null,
    nowPlaying: null,
    lowSpace: false,
    ...overrides,
  };
}

function renderRow(overrides: Partial<ScreenTableRow>) {
  return render(
    <ScreensTable rows={[row(overrides)]} playlists={[]} canvases={[]} canUpdate={false} />,
  );
}

describe("ScreensTable now playing column", () => {
  it("shows the label of an online screen as it is", () => {
    const { getByText, queryByText } = renderRow({ nowPlaying: "Playlist: Loop" });
    expect(getByText("Now playing")).toBeTruthy();
    expect(getByText("Playlist: Loop")).toBeTruthy();
    expect(queryByText("Low storage")).toBeNull();
  });

  it("marks the label of a screen that is not online as last reported", () => {
    const { getByText } = renderRow({ status: "OFFLINE", nowPlaying: "Playlist: Loop" });
    expect(getByText("Last reported: Playlist: Loop")).toBeTruthy();
  });

  it("says Not reported when there is no report", () => {
    const { getByText } = renderRow({ status: "OFFLINE" });
    expect(getByText("Not reported")).toBeTruthy();
  });

  it("adds Low storage when the screen reports it", () => {
    const { getByText } = renderRow({ nowPlaying: "Nothing", lowSpace: true });
    expect(getByText("Nothing")).toBeTruthy();
    expect(getByText("Low storage")).toBeTruthy();
  });
});
