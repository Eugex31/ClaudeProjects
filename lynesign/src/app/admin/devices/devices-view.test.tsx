import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import {
  DeviceFilters,
  LicenseCodeDialog,
  UnusedCodes,
} from "@/app/admin/devices/devices-view";
import { cancelLicenseCodeAction, createLicenseCodeAction } from "@/app/admin/devices/actions";
import type { TargetCustomer } from "@/lib/devices/types";

vi.mock("@/app/admin/devices/actions", () => ({
  createLicenseCodeAction: vi.fn(async () => ({ code: "ABCD-EFGH-JKLM" })),
  cancelLicenseCodeAction: vi.fn(async () => ({})),
}));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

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
    locations: [
      {
        id: "l1",
        name: "Lobby",
        screens: [
          { id: "s1", name: "Front", heldBy: null },
          { id: "s2", name: "Till", heldBy: "LS-001" },
        ],
      },
    ],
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

/** Posts the open form, past the browser's own checks. */
async function submit(button: string) {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: button }).closest("form")!);
  });
}

describe("the device filters", () => {
  const filters = (chosen = {}) =>
    render(
      <DeviceFilters
        customers={[{ id: "o1", name: "Acme" }]}
        versions={["1.0.0", "2.0.0"]}
        chosen={chosen}
      />,
    );

  it.each([
    ["Customer", "Acme", "/admin/devices?customer=o1"],
    ["Status", "Offline", "/admin/devices?status=offline"],
    ["Version", "2.0.0", "/admin/devices?version=2.0.0"],
  ])("puts the %s in the address", async (label, option, address) => {
    filters();

    await choose(label, option);

    expect(push).toHaveBeenCalledWith(address);
  });

  it("keeps the other filters, and drops one set back to all", async () => {
    filters({ organizationId: "o1", status: "online" });

    await choose("Version", "1.0.0");
    expect(push).toHaveBeenLastCalledWith(
      "/admin/devices?customer=o1&status=online&version=1.0.0",
    );

    await choose("Status", "Any status");
    expect(push).toHaveBeenLastCalledWith("/admin/devices?customer=o1");
  });
});

describe("a new license code", () => {
  async function open() {
    render(<LicenseCodeDialog customers={customers} />);
    await click("New license code");
  }

  it("is made for no screen unless one is chosen, and shown once", async () => {
    await open();

    await submit("Create code");

    expect(createLicenseCodeAction).toHaveBeenCalledWith(null);
    expect(screen.getByText("ABCD-EFGH-JKLM")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Create code" })).toBeNull();

    await click("Done");
    await click("New license code");
    expect(screen.queryByText("ABCD-EFGH-JKLM")).toBeNull();
    expect(screen.getByRole("button", { name: "Create code" })).toBeDefined();
  });

  /** Radix starts listening for outside clicks a tick after the dialog opens. */
  async function clickOutside() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
    });
  }

  async function escape() {
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    });
  }

  it.each([
    ["Escape", escape],
    ["a click outside", clickOutside],
  ])("can be left before there is a code by %s", async (_label, leave) => {
    await open();

    await leave();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["Escape", escape],
    ["a click outside", clickOutside],
  ])("stays on screen with its code through %s", async (_label, leave) => {
    await open();
    await submit("Create code");

    await leave();

    expect(screen.getByText("ABCD-EFGH-JKLM")).toBeDefined();
  });

  it("is closed by the dialog's own close button, and then forgotten", async () => {
    await open();
    await submit("Create code");

    await click("Close");

    expect(screen.queryByRole("dialog")).toBeNull();
    await click("New license code");
    expect(screen.queryByText("ABCD-EFGH-JKLM")).toBeNull();
  });

  it("takes an existing screen, naming the Pi that has one", async () => {
    await open();

    await choose("Customer", "Acme");
    await choose("Location", "Lobby");
    await choose("Screen", "Till (on LS-001)");
    await submit("Create code");

    expect(createLicenseCodeAction).toHaveBeenCalledWith({ screenId: "s2" });
  });

  it("takes a new screen at a location", async () => {
    await open();

    await choose("Customer", "Acme");
    await choose("Location", "Lobby");
    await choose("Screen", "New screen");
    fireEvent.change(screen.getByLabelText("Screen name"), { target: { value: "Window" } });
    await submit("Create code");

    expect(createLicenseCodeAction).toHaveBeenCalledWith({ locationId: "l1", name: "Window" });
  });

  it("asks for the rest of a half-chosen screen", async () => {
    await open();

    await choose("Customer", "Acme");
    await submit("Create code");
    expect(screen.getByRole("alert").textContent).toBe("Choose a location.");

    await choose("Location", "Lobby");
    await submit("Create code");
    expect(screen.getByRole("alert").textContent).toBe("Choose a screen.");

    expect(createLicenseCodeAction).not.toHaveBeenCalled();
  });

  it("shows why the server refused", async () => {
    vi.mocked(createLicenseCodeAction).mockResolvedValueOnce({
      error: "Set the location's time zone first.",
    });
    await open();

    await submit("Create code");

    expect(screen.getByRole("alert").textContent).toBe("Set the location's time zone first.");
    expect(screen.getByRole("button", { name: "Create code" })).toBeDefined();
  });
});

describe("the unused license codes", () => {
  const codes = [
    {
      id: "c1",
      hint: "JKLM",
      created: "30 Dec 2026",
      customer: "Acme",
      location: "Lobby",
      screen: "Front",
    },
    {
      id: "c2",
      hint: "WXYZ",
      created: "29 Dec 2026",
      customer: null,
      location: null,
      screen: null,
    },
  ];
  const cells = (hint: string) =>
    Array.from(screen.getByText(hint).closest("tr")!.cells, (cell) => cell.textContent);

  it("are listed by their last four characters, with what each is for", () => {
    render(<UnusedCodes codes={codes} />);

    expect(cells("JKLM")).toEqual(["JKLM", "Acme", "Lobby", "Front", "30 Dec 2026", "Cancel"]);
    expect(cells("WXYZ")).toEqual(["WXYZ", "No screen", "", "", "29 Dec 2026", "Cancel"]);
  });

  it("shows nothing when there are none", () => {
    const { container } = render(<UnusedCodes codes={[]} />);

    expect(container.textContent).toBe("");
  });

  it("are cancelled only once confirmed", async () => {
    render(<UnusedCodes codes={codes} />);
    const ask = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Cancel code ending JKLM" }));
      });
    };

    await ask();
    expect(cancelLicenseCodeAction).not.toHaveBeenCalled();
    await click("Keep it");
    expect(screen.queryByRole("dialog")).toBeNull();

    await ask();
    await click("Cancel code");

    expect(cancelLicenseCodeAction).toHaveBeenCalledWith("c1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows why the server refused", async () => {
    vi.mocked(cancelLicenseCodeAction).mockResolvedValueOnce({
      error: "That license code can no longer be cancelled.",
    });
    render(<UnusedCodes codes={codes} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel code ending WXYZ" }));
    });
    await click("Cancel code");

    expect(screen.getByRole("alert").textContent).toBe(
      "That license code can no longer be cancelled.",
    );
  });
});
