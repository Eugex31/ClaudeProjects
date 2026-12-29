import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import {
  BreakSettingsForm,
  SponsorDialog,
  SponsorTable,
  type SponsorRow,
} from "@/app/admin/breaks/breaks-view";
import {
  saveBreakSettingsAction,
  saveSponsorAction,
  setSponsorEnabledAction,
} from "@/app/admin/breaks/actions";

vi.mock("@/app/admin/breaks/actions", () => ({
  saveSponsorAction: vi.fn(async () => ({})),
  setSponsorEnabledAction: vi.fn(async () => ({})),
  saveBreakSettingsAction: vi.fn(async () => ({})),
}));

beforeAll(() => {
  // What the Radix select and checkbox need under jsdom.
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

const acme: SponsorRow = {
  id: "s1",
  name: "Acme Coffee",
  logoUrl: "http://files.test/a.png",
  startsOn: "2026-12-01",
  endsOn: "2026-12-31",
  dates: "1 Dec 2026 to 31 Dec 2026",
  states: ["FL"],
  enabled: true,
  plays: [],
};

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

/** Posts the open form, past the browser's own checks. */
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

/** jsdom lets no script put a file in a file field, so the list is replaced. */
function pick(size: number) {
  const logo = new File([new Uint8Array(size)], "logo.png", { type: "image/png" });
  Object.defineProperty(screen.getByLabelText("Logo"), "files", { value: [logo] });
}

const posted = () => vi.mocked(saveSponsorAction).mock.calls[0][0];

describe("the break settings form", () => {
  it("saves both numbers", async () => {
    render(<BreakSettingsForm everyMinutes={3} seconds={15} />);

    fill("Minutes between breaks", "5");
    fill("Seconds each break lasts", "20");
    await submit("Save");

    expect(saveBreakSettingsAction).toHaveBeenCalledWith(5, 20);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows why the server refused", async () => {
    vi.mocked(saveBreakSettingsAction).mockResolvedValueOnce({ error: "Out of range." });
    render(<BreakSettingsForm everyMinutes={3} seconds={15} />);

    await submit("Save");

    expect(screen.getByRole("alert").textContent).toBe("Out of range.");
  });
});

describe("adding a sponsor", () => {
  async function open() {
    render(<SponsorDialog />);
    await click("Add sponsor");
    fill("Name", "Acme Coffee");
    fill("First day", "2026-12-01");
    fill("Last day", "2026-12-31");
  }

  it("posts the details and closes", async () => {
    await open();

    await submit("Save sponsor");

    expect(posted().get("name")).toBe("Acme Coffee");
    expect(posted().get("startsOn")).toBe("2026-12-01");
    expect(posted().get("endsOn")).toBe("2026-12-31");
    expect(posted().get("where")).toBe("everywhere");
    expect(posted().getAll("states")).toEqual([]);
    expect(posted().has("id")).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("posts the chosen states", async () => {
    await open();
    expect(screen.queryByRole("checkbox")).toBeNull();

    await choose("Where it appears", "Chosen states");
    fireEvent.click(screen.getByRole("checkbox", { name: "Florida" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Georgia" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas" }));
    await submit("Save sponsor");

    expect(posted().get("where")).toBe("states");
    expect(posted().getAll("states")).toEqual(["FL", "GA"]);
  });

  it("does not send a logo over 500 KB", async () => {
    await open();
    pick(500 * 1024 + 1);

    await submit("Save sponsor");

    expect(screen.getByRole("alert").textContent).toBe("The logo must be 500 KB or smaller.");
    expect(saveSponsorAction).not.toHaveBeenCalled();
  });

  it("stays open with the server's refusal, and forgets it once closed", async () => {
    vi.mocked(saveSponsorAction).mockResolvedValueOnce({ error: "Choose a logo." });
    await open();

    await submit("Save sponsor");
    expect(screen.getByRole("alert").textContent).toBe("Choose a logo.");
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Acme Coffee");

    await act(async () => {
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    });
    await click("Add sponsor");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("");
  });

  it("takes PNG and JPEG logos, and needs one", async () => {
    await open();

    const logo = screen.getByLabelText<HTMLInputElement>("Logo");
    expect(logo.accept).toBe("image/png,image/jpeg");
    expect(logo.required).toBe(true);
  });
});

describe("editing a sponsor", () => {
  it("is filled in, needs no new logo and posts the id", async () => {
    render(<SponsorDialog sponsor={acme} />);
    await click("Edit Acme Coffee");

    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Acme Coffee");
    expect(screen.getByLabelText<HTMLInputElement>("Logo").required).toBe(false);
    expect(screen.getByRole("checkbox", { name: "Florida" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    await submit("Save sponsor");

    expect(posted().get("id")).toBe("s1");
    // With no file chosen the field is not sent, so the logo is kept.
    expect(posted().has("logo")).toBe(false);
    expect(posted().get("startsOn")).toBe("2026-12-01");
    expect(posted().get("endsOn")).toBe("2026-12-31");
    expect(posted().get("where")).toBe("states");
    expect(posted().getAll("states")).toEqual(["FL"]);
  });
});

describe("the sponsor table", () => {
  it("switches a sponsor off, and one that is off back on", async () => {
    render(<SponsorTable sponsors={[acme, { ...acme, id: "s2", name: "Bank", enabled: false }]} />);

    await click("Switch off Acme Coffee");
    await click("Switch on Bank");

    expect(vi.mocked(setSponsorEnabledAction).mock.calls).toEqual([
      ["s1", false],
      ["s2", true],
    ]);
  });

  it("shows each sponsor's total and its days", () => {
    const plays = [
      { day: "28 Dec 2026", count: 1200 },
      { day: "26 Dec 2026", count: 34 },
    ];
    render(
      <SponsorTable sponsors={[{ ...acme, plays }, { ...acme, id: "s2", name: "Bank" }]} />,
    );

    const row = within(screen.getByText("Acme Coffee").closest("tr")!);
    expect(row.getByText("1,234").tagName).toBe("SUMMARY");
    expect(row.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "28 Dec 2026: 1,200",
      "26 Dec 2026: 34",
    ]);
    expect(within(screen.getByText("Bank").closest("tr")!).getByText("0")).toBeDefined();
  });

  it("shows why the server refused", async () => {
    vi.mocked(setSponsorEnabledAction).mockResolvedValueOnce({
      error: "That sponsor no longer exists.",
    });
    render(<SponsorTable sponsors={[acme]} />);

    await click("Switch off Acme Coffee");

    expect(screen.getByRole("alert").textContent).toBe("That sponsor no longer exists.");
  });
});
