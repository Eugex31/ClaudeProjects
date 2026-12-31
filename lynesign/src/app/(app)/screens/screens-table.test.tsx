import { act, fireEvent, render, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { setScreenBreaks, setScreenHours, updateScreen } from "@/app/(app)/screens/actions";
import { ScreensTable, type ScreenTableRow } from "@/app/(app)/screens/screens-table";
import { PageOrganizationProvider } from "@/components/app/page-organization";

// The row dialogs pull in the "use server" module; the table only needs its shape.
vi.mock("@/app/(app)/screens/actions", () => ({
  setScreenContentSource: vi.fn(async () => ({ ok: true })),
  setScreenBreaks: vi.fn(async () => ({})),
  setScreenHours: vi.fn(async () => ({})),
  updateScreen: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function row(overrides: Partial<ScreenTableRow>): ScreenTableRow {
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
    hours: null,
    ...overrides,
  };
}

function renderRow(overrides: Partial<ScreenTableRow>) {
  return render(
    <ScreensTable
      rows={[row(overrides)]}
      locations={[]}
      playlists={[]}
      canvases={[]}
      canUpdate={false}
    />,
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
        <ScreensTable rows={[row({ breaksEnabled })]} locations={[]} playlists={[]} canvases={[]} canUpdate />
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

describe("ScreensTable hours column", () => {
  const own = [null, [600, 1080], null, null, null, null, null] as ScreenTableRow["hours"];

  it("says whose hours a screen keeps, with no button to someone who cannot update", () => {
    const followed = renderRow({});
    expect(followed.getByText("As location")).toBeTruthy();
    expect(followed.queryByRole("button", { name: /hours/i })).toBeNull();
    followed.unmount();

    expect(renderRow({ hours: own }).getByText("Custom")).toBeTruthy();
  });

  it("saves what is chosen for the screen", async () => {
    const view = render(
      <PageOrganizationProvider organizationId="o1">
        <ScreensTable rows={[row({ hours: own })]} locations={[]} playlists={[]} canvases={[]} canUpdate />
      </PageOrganizationProvider>,
    );
    fireEvent.click(view.getByRole("button", { name: "Change hours of Wall" }));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Save hours" }));
    });

    expect(setScreenHours).toHaveBeenCalledWith("o1", "s1", JSON.stringify(own));
  });
});


const places = [
  { id: "l1", name: "HQ", address: "1 Main St, Houston, TX 77002", timeZone: "America/Chicago", hours: "All day" },
  { id: "l2", name: "Depot", address: "No address", timeZone: "UTC", hours: "Mon-Fri 9 AM-5 PM" },
];

describe("ScreensTable Pi ID", () => {
  it("is under the screen name, or says there is no Pi", () => {
    const named = renderRow({ piId: "LS-001" });
    expect(named.getByText("Pi LS-001")).toBeTruthy();
    named.unmount();

    expect(renderRow({}).getByText("No Pi")).toBeTruthy();
  });
});

describe("ScreensTable location", () => {
  const table = (canUpdate: boolean) =>
    render(
      <PageOrganizationProvider organizationId="o1">
        <ScreensTable
          rows={[row({})]}
          locations={places}
          playlists={[]}
          canvases={[]}
          canUpdate={canUpdate}
        />
      </PageOrganizationProvider>,
    );

  it("shows the address the Locations page shows, with no Edit for someone who cannot", () => {
    const view = table(false);
    expect(view.getByText("1 Main St, Houston, TX 77002")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Edit Wall" })).toBeNull();
    view.unmount();
  });

  it("edits the name and location, saying what the chosen location brings", async () => {
    const view = table(true);
    fireEvent.click(view.getByRole("button", { name: "Edit Wall" }));
    const dialog = within(view.baseElement.querySelector("[role=dialog]") as HTMLElement);
    expect((dialog.getByLabelText("Name") as HTMLInputElement).value).toBe("Wall");
    expect(dialog.getByText("America/Chicago")).toBeTruthy();

    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Window" } });
    fireEvent.change(dialog.getByLabelText("Location"), { target: { value: "l2" } });
    expect(dialog.getByText("No address")).toBeTruthy();
    expect(dialog.getByText("Mon-Fri 9 AM-5 PM")).toBeTruthy();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    });

    expect(updateScreen).toHaveBeenCalledWith("o1", "s1", { name: "Window", locationId: "l2" });
    view.unmount();
  });
});
