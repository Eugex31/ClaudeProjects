import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";

import {
  removeScreen,
  setScreenBreaks,
  setScreenHours,
  setScreenNetwork,
  setScreenTrivia,
  updateScreen,
} from "@/app/(app)/screens/actions";
import { PageOrganizationProvider } from "@/components/app/page-organization";
import { ScreenDetail } from "@/components/app/screens/screen-detail";
import type { ScreenRow } from "@/lib/screens/rows";

vi.mock("@/app/(app)/screens/actions", () => ({
  removeScreen: vi.fn(async () => ({})),
  setScreenContentSource: vi.fn(async () => ({ ok: true })),
  setScreenBreaks: vi.fn(async () => ({})),
  setScreenHours: vi.fn(async () => ({})),
  setScreenNetwork: vi.fn(async () => ({})),
  setScreenTrivia: vi.fn(async () => ({})),
  updateScreen: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const own = [null, [600, 1080], null, null, null, null, null] as ScreenRow["hours"];

const places = [
  { id: "l1", name: "HQ", address: "1 Main St, Houston, TX 77002", timeZone: "America/Chicago", hours: "All day" },
  { id: "l2", name: "Depot", address: "No address", timeZone: "UTC", hours: "Mon-Fri 9 AM-5 PM" },
];

function show(
  overrides: Partial<ScreenRow> = {},
  may: { update: boolean; remove: boolean; campaigns?: boolean } = { update: true, remove: true },
) {
  const screen: ScreenRow = {
    id: "s1",
    name: "Wall",
    piId: null,
    locationId: "l1",
    locationName: "HQ",
    status: "ONLINE",
    lastSeen: "1 minute ago",
    playlistId: "p1",
    canvasId: null,
    playlistName: "Loop",
    canvasName: null,
    nowPlaying: "Playlist: Loop",
    lowSpace: false,
    breaksEnabled: true,
    triviaEnabled: true,
    networkEnabled: true,
    hours: null,
    ...overrides,
  };
  return render(
    <PageOrganizationProvider organizationId="o1">
      <ScreenDetail
        screen={screen}
        locations={places}
        playlists={[{ id: "p1", name: "Loop" }]}
        canvases={[]}
        canUpdate={may.update}
        canRemove={may.remove}
        canSwitchCampaigns={may.campaigns ?? false}
      />
    </PageOrganizationProvider>,
  );
}

const dialogOf = (view: ReturnType<typeof show>) =>
  within(view.baseElement.querySelector("[role=dialog]") as HTMLElement);

describe("ScreenDetail", () => {
  it("shows the screen, its location as the Locations page has it, and its content", () => {
    const view = show({ piId: "LS-001", lowSpace: true });

    for (const text of [
      "LS-001",
      "1 minute ago",
      "1 Main St, Houston, TX 77002",
      "America/Chicago",
      "All day",
      "Playlist: Loop",
      "Low storage",
    ]) {
      expect(view.getAllByText(text).length, text).toBeGreaterThan(0);
    }
  });

  it("offers no change to someone who cannot make one", () => {
    const view = show({ hours: own, breaksEnabled: false }, { update: false, remove: false });

    expect(view.queryByRole("button", { name: /Edit|Change|Remove|weather|trivia|campaigns|hours/ })).toBeNull();
    expect(view.getByRole("button", { name: "Preview" })).toBeTruthy();
    expect(view.getByText("Custom")).toBeTruthy();
    expect(view.getByText("Off")).toBeTruthy();
  });

  it.each([
    [true, "On", "Turn weather off for Wall"],
    [false, "Off", "Turn weather on for Wall"],
  ])("switches weather from %s with its button", async (breaksEnabled, text, label) => {
    const view = show({ breaksEnabled });
    const button = view.getByRole("button", { name: label });
    expect(button.textContent).toBe(text);
    await act(async () => {
      fireEvent.click(button);
    });

    expect(vi.mocked(setScreenBreaks).mock.calls).toEqual([["o1", "s1", !breaksEnabled]]);
  });

  it("switches trivia with a button of its own", async () => {
    const view = show({ triviaEnabled: false });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Turn trivia on for Wall" }));
    });

    expect(setScreenTrivia).toHaveBeenCalledWith("o1", "s1", true);
    expect(setScreenBreaks).not.toHaveBeenCalled();
  });

  it("switches network campaigns only where that is offered", async () => {
    const customer = show();
    expect(customer.queryByText("Network campaigns")).toBeNull();
    cleanup();

    const team = show({}, { update: true, remove: true, campaigns: true });
    await act(async () => {
      fireEvent.click(team.getByRole("button", { name: "Turn network campaigns off for Wall" }));
    });

    expect(setScreenNetwork).toHaveBeenCalledWith("o1", "s1", false);
  });

  it("shows why a switch was refused", async () => {
    vi.mocked(setScreenTrivia).mockResolvedValueOnce({ error: "That screen no longer exists." });
    const view = show();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Turn trivia off for Wall" }));
    });

    expect(view.getByRole("alert").textContent).toBe("That screen no longer exists.");
  });

  it("saves the hours chosen for the screen", async () => {
    const view = show({ hours: own });
    fireEvent.click(view.getByRole("button", { name: "Change hours of Wall" }));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Save hours" }));
    });

    expect(setScreenHours).toHaveBeenCalledWith("o1", "s1", JSON.stringify(own));
  });

  it("edits the name and location, saying what the chosen location brings", async () => {
    const view = show();
    fireEvent.click(view.getByRole("button", { name: "Edit Wall" }));
    const dialog = dialogOf(view);
    expect((dialog.getByLabelText("Name") as HTMLInputElement).value).toBe("Wall");

    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Window" } });
    fireEvent.change(dialog.getByLabelText("Location"), { target: { value: "l2" } });
    expect(dialog.getByText("No address")).toBeTruthy();
    expect(dialog.getByText("Mon-Fri 9 AM-5 PM")).toBeTruthy();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    });

    expect(updateScreen).toHaveBeenCalledWith("o1", "s1", { name: "Window", locationId: "l2" });
  });

  it("removes the screen only after asking", async () => {
    const view = show();
    fireEvent.click(view.getByRole("button", { name: "Remove Wall" }));
    expect(removeScreen).not.toHaveBeenCalled();
    const dialog = dialogOf(view);
    expect(dialog.getByText(/Past plays stay in Analytics/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
    });

    expect(removeScreen).toHaveBeenCalledWith("o1", "s1");
  });

  it("says why a screen with a Pi cannot be removed", () => {
    const view = show({ piId: "LS-001" });
    fireEvent.click(view.getByRole("button", { name: "Remove Wall" }));
    const dialog = dialogOf(view);

    expect(dialog.getByText(/Ask LyneSign to move it first/)).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Remove" })).toBeNull();
  });
});
