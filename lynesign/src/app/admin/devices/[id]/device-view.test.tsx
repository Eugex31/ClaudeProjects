import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import { DetailsForm, DeviceActions } from "@/app/admin/devices/[id]/device-view";
import {
  assignDeviceAction,
  retireDeviceAction,
  saveDeviceDetailsAction,
  sendCommandAction,
  unassignDeviceAction,
} from "@/app/admin/devices/actions";
import { offerReleaseAction } from "@/app/admin/releases/actions";
import type { TargetCustomer } from "@/lib/devices/types";

vi.mock("@/app/admin/releases/actions", () => ({
  offerReleaseAction: vi.fn(async () => ({ count: 1 })),
}));

vi.mock("@/app/admin/devices/actions", () => ({
  createLicenseCodeAction: vi.fn(),
  assignDeviceAction: vi.fn(async () => ({})),
  unassignDeviceAction: vi.fn(async () => ({})),
  sendCommandAction: vi.fn(async () => ({})),
  retireDeviceAction: vi.fn(async () => ({})),
  saveDeviceDetailsAction: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  // What the Radix select needs under jsdom.
  const proto = window.Element.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView = vi.fn();
  proto.hasPointerCapture = vi.fn(() => false);
  proto.releasePointerCapture = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

beforeEach(() => {
  vi.clearAllMocks();
});

const customers: TargetCustomer[] = [
  {
    id: "o1",
    name: "Acme",
    locations: [{ id: "l1", name: "Lobby", screens: [{ id: "s1", name: "Front", heldBy: null }] }],
  },
];

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function choose(combobox: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), { key: "Enter" });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("option", { name: option }), { key: "Enter" });
  });
}

async function submit(button: string) {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: button }).closest("form")!);
  });
}

const releases = [
  { id: "r2", version: "20261231.0900" },
  { id: "r1", version: "20261230.1200" },
];

const actions = (hasScreen = true, offered = releases) =>
  render(
    <DeviceActions
      id="d1"
      name="LS-001"
      hasScreen={hasScreen}
      customers={customers}
      releases={offered}
    />,
  );

describe("the actions on a device", () => {
  it("assigns a screen and closes", async () => {
    actions();
    await click("Assign");

    await choose("Customer", "Acme");
    await choose("Location", "Lobby");
    await choose("Screen", "Front");
    await submit("Assign screen");

    expect(assignDeviceAction).toHaveBeenCalledWith("d1", { screenId: "s1" }, false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /** Chooses the screen that the server says LS-002 has. */
  async function chooseHeld() {
    vi.mocked(assignDeviceAction).mockResolvedValueOnce({ heldBy: "LS-002" });
    actions();
    await click("Assign");
    await choose("Customer", "Acme");
    await choose("Location", "Lobby");
    await choose("Screen", "Front");
    await submit("Assign screen");
  }

  it("asks before taking a screen from another Pi, saying what that does", async () => {
    await chooseHeld();

    const said = screen.getByRole("dialog").textContent;
    expect(said).toContain("LS-002 stops playing within a minute, even if LS-001 is offline.");
    expect(said).toContain("A license code made for that screen moves it only when the code is");
    expect(assignDeviceAction).toHaveBeenCalledTimes(1);

    await click("Move screen");

    expect(assignDeviceAction).toHaveBeenLastCalledWith("d1", { screenId: "s1" }, true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("takes nothing when that is cancelled", async () => {
    await chooseHeld();

    await click("Cancel");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(assignDeviceAction).toHaveBeenCalledTimes(1);
  });

  it("shows why the server refused the move", async () => {
    await chooseHeld();
    vi.mocked(assignDeviceAction).mockResolvedValueOnce({
      error: "That Pi no longer exists or is retired.",
    });

    await click("Move screen");

    expect(screen.getByRole("alert").textContent).toBe("That Pi no longer exists or is retired.");
  });

  it("asks for a customer before assigning", async () => {
    actions();
    await click("Assign");

    await submit("Assign screen");

    expect(screen.getByRole("alert").textContent).toBe("Choose a customer.");
    expect(assignDeviceAction).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's refusal", async () => {
    vi.mocked(assignDeviceAction).mockResolvedValueOnce({
      error: "Your plan allows 3 screens. Upgrade to add more.",
    });
    actions();
    await click("Assign");
    await choose("Customer", "Acme");
    await choose("Location", "Lobby");
    await choose("Screen", "New screen");
    fireEvent.change(screen.getByLabelText("Screen name"), { target: { value: "Window" } });

    await submit("Assign screen");

    expect(assignDeviceAction).toHaveBeenCalledWith(
      "d1",
      { locationId: "l1", name: "Window" },
      false,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Your plan allows 3 screens. Upgrade to add more.",
    );
  });

  it.each([
    ["Restart player", "restart-player"],
    ["Restart Pi", "reboot"],
  ])("%s sends the command", async (button, command) => {
    actions();

    await click(button);

    expect(sendCommandAction).toHaveBeenCalledWith("d1", command);
  });

  it.each([
    ["Unassign", "Unassign Pi", unassignDeviceAction],
    ["Retire", "Retire Pi", retireDeviceAction],
  ])("%s asks first", async (button, confirm, action) => {
    actions();

    await click(button);
    expect(action).not.toHaveBeenCalled();
    await click("Cancel");
    expect(screen.queryByRole("dialog")).toBeNull();

    await click(button);
    await click(confirm);
    expect(action).toHaveBeenCalledWith("d1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows why the server refused", async () => {
    vi.mocked(sendCommandAction).mockResolvedValueOnce({
      error: "That Pi no longer exists or is retired.",
    });
    actions();

    await click("Restart Pi");

    expect(screen.getByRole("alert").textContent).toBe("That Pi no longer exists or is retired.");
  });

  it("offers no unassigning of a Pi with no screen", () => {
    actions(false);

    expect(screen.queryByRole("button", { name: "Unassign" })).toBeNull();
  });
});

describe("installing a release on a device", () => {
  it.each([
    ["at night", false],
    ["now", true],
  ])("sends the chosen release to install %s", async (_label, now) => {
    actions();
    await click("Install release");
    await choose("Release", "20261230.1200");
    if (now) fireEvent.click(screen.getByRole("checkbox", { name: "Install now" }));

    await click("Send release");

    expect(offerReleaseAction).toHaveBeenCalledWith("r1", ["d1"], now);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts with the newest, and keeps the dialog open with a refusal", async () => {
    vi.mocked(offerReleaseAction).mockResolvedValueOnce({
      error: "That release no longer exists.",
    });
    actions();
    await click("Install release");

    await click("Send release");

    expect(offerReleaseAction).toHaveBeenCalledWith("r2", ["d1"], false);
    expect(screen.getByRole("alert").textContent).toBe("That release no longer exists.");
  });

  it("is not offered with no release to install", () => {
    actions(true, []);

    expect(screen.queryByRole("button", { name: "Install release" })).toBeNull();
  });
});

describe("the tag and notes", () => {
  it("saves both", async () => {
    render(<DetailsForm id="d1" tag="LS-001" notes="" />);

    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Cracked case" } });
    await submit("Save");

    expect(saveDeviceDetailsAction).toHaveBeenCalledWith("d1", {
      tag: "LS-001",
      notes: "Cracked case",
    });
  });

  it("shows why the server refused", async () => {
    vi.mocked(saveDeviceDetailsAction).mockResolvedValueOnce({
      error: "A tag can be 64 characters at most.",
    });
    render(<DetailsForm id="d1" tag="" notes="" />);

    await submit("Save");

    expect(screen.getByRole("alert").textContent).toBe("A tag can be 64 characters at most.");
  });
});
