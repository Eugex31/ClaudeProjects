import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import { TvDialog, type PiOption } from "@/app/admin/tvs/tvs-view";
import { saveTvAction } from "@/app/admin/tvs/actions";
import type { TvRow } from "@/lib/platform/tvs";

vi.mock("@/app/admin/tvs/actions", () => ({ saveTvAction: vi.fn(async () => ({})) }));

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

const pis: PiOption[] = [
  { id: "d1", label: "LS-001", retired: false },
  { id: "d2", label: "10000000bbbb", retired: false },
  { id: "d3", label: "LS-003", retired: true },
];

const samsung: TvRow = {
  id: "t1",
  make: "Samsung",
  model: "QM43C",
  sizeInches: 43,
  serial: "SN1",
  notes: "Wall mount",
  deviceId: "d3",
  device: { serial: "10000000cccc", tag: "LS-003" },
};

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function submit(button: string) {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: button }).closest("form")!);
  });
}

async function choose(combobox: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), { key: "Enter" });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("option", { name: option }), { key: "Enter" });
  });
}

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const posted = () => Object.fromEntries(vi.mocked(saveTvAction).mock.calls[0][0]);

describe("adding a TV", () => {
  it("posts the details with the chosen Pi and closes", async () => {
    render(<TvDialog pis={pis} />);
    await click("Add TV");
    fill("Make", "Samsung");
    fill("Model", "QM43C");
    fill("Size in inches", "43");
    fill("Serial number", "SN1");
    fill("Note", "Wall mount");
    await choose("Pi", "10000000bbbb");

    await submit("Save TV");

    expect(posted()).toEqual({
      make: "Samsung",
      model: "QM43C",
      sizeInches: "43",
      serial: "SN1",
      notes: "Wall mount",
      deviceId: "d2",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers no retired Pi", async () => {
    render(<TvDialog pis={pis} />);
    await click("Add TV");

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Pi" }), { key: "Enter" });

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "No Pi",
      "LS-001",
      "10000000bbbb",
    ]);
  });

  it("stays open with the server's refusal", async () => {
    vi.mocked(saveTvAction).mockResolvedValueOnce({ error: "That Pi already has another TV." });
    render(<TvDialog pis={pis} />);
    await click("Add TV");

    await submit("Save TV");

    expect(screen.getByRole("alert").textContent).toBe("That Pi already has another TV.");
  });
});

describe("editing a TV", () => {
  it("is filled in, keeps its retired Pi and posts the id", async () => {
    render(<TvDialog tv={samsung} pis={pis} />);
    await click("Edit Samsung QM43C");

    await submit("Save TV");

    expect(posted()).toEqual({
      id: "t1",
      make: "Samsung",
      model: "QM43C",
      sizeInches: "43",
      serial: "SN1",
      notes: "Wall mount",
      deviceId: "d3",
    });
  });

  it("can take the TV off its Pi", async () => {
    render(<TvDialog tv={samsung} pis={pis} />);
    await click("Edit Samsung QM43C");
    await choose("Pi", "No Pi");

    await submit("Save TV");

    expect(posted().deviceId).toBe("");
  });
});
