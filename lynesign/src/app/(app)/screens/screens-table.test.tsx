import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { ScreensTable } from "@/app/(app)/screens/screens-table";
import type { ScreenRow } from "@/lib/screens/rows";

function row(overrides: Partial<ScreenRow>): ScreenRow {
  return {
    id: "s1",
    name: "Wall",
    locationId: "l1",
    locationName: "HQ",
    piId: null,
    status: "ONLINE",
    lastSeen: "1 minute ago",
    playlistId: null,
    canvasId: null,
    playlistName: null,
    canvasName: null,
    nowPlaying: null,
    lowSpace: false,
    breaksEnabled: true,
    triviaEnabled: true,
    networkEnabled: true,
    hours: null,
    ...overrides,
  };
}

function renderRow(overrides: Partial<ScreenRow>) {
  return render(<ScreensTable rows={[row(overrides)]} />);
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

  it("shows an asleep screen as playing nothing now, not as last reported", () => {
    const { getByText } = renderRow({ status: "ASLEEP", nowPlaying: "Nothing" });
    expect(getByText("Asleep")).toBeTruthy();
    expect(getByText("Nothing")).toBeTruthy();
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

describe("ScreensTable", () => {
  it("shows the essentials, with the name opening the screen's own page", () => {
    const view = renderRow({});
    expect(view.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Name",
      "Location",
      "Status",
      "Now playing",
    ]);
    expect(view.getByRole("link", { name: "Wall" }).getAttribute("href")).toBe("/screens/s1");
    expect(view.getByText("HQ")).toBeTruthy();
    expect(view.getByText("1 minute ago")).toBeTruthy();
    expect(view.queryByRole("button", { name: /Edit|Change|Preview|breaks|hours/ })).toBeNull();
    view.unmount();
  });

  it("has the Pi ID under the screen name, or says there is no Pi", () => {
    const named = renderRow({ piId: "LS-001" });
    expect(named.getByText("Pi LS-001")).toBeTruthy();
    named.unmount();

    expect(renderRow({}).getByText("No Pi")).toBeTruthy();
  });
});
