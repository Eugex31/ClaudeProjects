import { act, fireEvent, render } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { setScreenBreaks } from "@/app/(app)/screens/actions";
import { ScreensTable, type ScreenTableRow } from "@/app/(app)/screens/screens-table";
import { PageOrganizationProvider } from "@/components/app/page-organization";

// The row dialogs pull in the "use server" module; the table only needs its shape.
vi.mock("@/app/(app)/screens/actions", () => ({
  setScreenContentSource: vi.fn(async () => ({ ok: true })),
  setScreenBreaks: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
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
    breaksEnabled: true,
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

describe("ScreensTable breaks column", () => {
  it("says On or Off, with no button, to someone who cannot update", () => {
    const on = renderRow({});
    expect(on.getByText("Breaks")).toBeTruthy();
    expect(on.getByText("On")).toBeTruthy();
    expect(on.queryByRole("button", { name: /breaks/i })).toBeNull();
    on.unmount();

    expect(renderRow({ breaksEnabled: false }).getByText("Off")).toBeTruthy();
  });

  it.each([
    [true, "On", "Turn breaks off for Wall"],
    [false, "Off", "Turn breaks on for Wall"],
  ])("switches from %s with its button", async (breaksEnabled, text, label) => {
    vi.mocked(setScreenBreaks).mockClear();
    const { getByRole } = render(
      <PageOrganizationProvider organizationId="o1">
        <ScreensTable rows={[row({ breaksEnabled })]} playlists={[]} canvases={[]} canUpdate />
      </PageOrganizationProvider>,
    );

    const button = getByRole("button", { name: label });
    expect(button.textContent).toBe(text);
    await act(async () => {
      fireEvent.click(button);
    });

    expect(vi.mocked(setScreenBreaks).mock.calls).toEqual([["o1", "s1", !breaksEnabled]]);
  });
});
