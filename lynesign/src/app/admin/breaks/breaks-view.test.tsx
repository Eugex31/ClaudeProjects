import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import {
  BreakSettingsForm,
  SponsorDialog,
  SponsorTable,
  type SponsorRow,
  WeatherSwitch,
} from "@/app/admin/breaks/breaks-view";
import {
  saveBreakSettingsAction,
  saveSponsorAction,
  setSponsorEnabledAction,
  setWeatherBreaksAction,
  startSponsorUploadAction,
} from "@/app/admin/breaks/actions";

vi.mock("@/app/admin/breaks/actions", () => ({
  saveSponsorAction: vi.fn(async () => ({})),
  startSponsorUploadAction: vi.fn(async () => ({
    key: "platform/sponsor-uploads/abc",
    upload: { url: "http://files.test/put", headers: { "content-type": "video/mp4" } },
  })),
  setSponsorEnabledAction: vi.fn(async () => ({})),
  saveBreakSettingsAction: vi.fn(async () => ({})),
  setWeatherBreaksAction: vi.fn(async () => ({})),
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

const put = vi.fn(async () => new Response(null, { status: 200 }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", put);
});

const acme: SponsorRow = {
  id: "s1",
  name: "Acme Coffee",
  bannerUrl: "http://files.test/a.png",
  video: false,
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
function pick(size: number, type = "video/mp4"): File {
  const banner = new File([new Uint8Array(size)], "banner", { type });
  Object.defineProperty(screen.getByLabelText("Banner"), "files", { value: [banner] });
  return banner;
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

  it("uploads the banner, posts the details and closes", async () => {
    await open();
    const banner = pick(64);

    await submit("Save sponsor");

    expect(startSponsorUploadAction).toHaveBeenCalledWith(64, "video/mp4");
    expect(put).toHaveBeenCalledWith("http://files.test/put", {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: banner,
    });
    expect(posted().get("uploadKey")).toBe("platform/sponsor-uploads/abc");
    // The file itself went to storage, not to the server.
    expect(posted().has("banner")).toBe(false);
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

  it.each([
    [20 * 1024 * 1024 + 1, "video/mp4", "The banner must be 20 MB or smaller."],
    [64, "image/svg+xml", "The banner must be an MP4 video or a GIF, PNG or JPEG picture."],
  ])("does not upload %s bytes of %s", async (size, type, error) => {
    await open();
    pick(size, type);

    await submit("Save sponsor");

    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(startSponsorUploadAction).not.toHaveBeenCalled();
    expect(saveSponsorAction).not.toHaveBeenCalled();
  });

  it.each([
    ["storage refuses it", () => put.mockResolvedValueOnce(new Response(null, { status: 403 }))],
    ["the network drops", () => put.mockRejectedValueOnce(new Error("offline"))],
  ])("saves nothing when %s", async (_, fail) => {
    fail();
    await open();
    pick(64);

    await submit("Save sponsor");

    expect(screen.getByRole("alert").textContent).toBe(
      "The banner could not be uploaded. Try again.",
    );
    expect(saveSponsorAction).not.toHaveBeenCalled();
  });

  it("shows why there is nowhere to put it", async () => {
    vi.mocked(startSponsorUploadAction).mockResolvedValueOnce({ error: "The file is empty." });
    await open();
    pick(64);

    await submit("Save sponsor");

    expect(screen.getByRole("alert").textContent).toBe("The file is empty.");
    expect(put).not.toHaveBeenCalled();
    expect(saveSponsorAction).not.toHaveBeenCalled();
  });

  it("stays open with the server's refusal, and forgets it once closed", async () => {
    vi.mocked(saveSponsorAction).mockResolvedValueOnce({ error: "Choose a banner." });
    await open();

    await submit("Save sponsor");
    expect(screen.getByRole("alert").textContent).toBe("Choose a banner.");
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Acme Coffee");

    await act(async () => {
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    });
    await click("Add sponsor");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("");
  });

  it("takes a video or a picture as the banner, and needs one", async () => {
    await open();

    const banner = screen.getByLabelText<HTMLInputElement>("Banner");
    expect(banner.accept).toBe("video/mp4,image/gif,image/png,image/jpeg");
    expect(banner.required).toBe(true);
    expect(screen.getByText(/Best size 1620 x 300/)).toBeDefined();
  });
});

describe("editing a sponsor", () => {
  it("is filled in, needs no new banner and posts the id", async () => {
    render(<SponsorDialog sponsor={acme} />);
    await click("Edit Acme Coffee");

    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Acme Coffee");
    expect(screen.getByLabelText<HTMLInputElement>("Banner").required).toBe(false);
    expect(screen.getByRole("checkbox", { name: "Florida" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    await submit("Save sponsor");

    expect(posted().get("id")).toBe("s1");
    // With no file chosen nothing is uploaded, so the banner is kept.
    expect(startSponsorUploadAction).not.toHaveBeenCalled();
    expect(posted().has("banner")).toBe(false);
    expect(posted().has("uploadKey")).toBe(false);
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

describe("WeatherSwitch", () => {
  it("stops the weather only once confirmed", async () => {
    render(<WeatherSwitch on />);

    await click("Stop weather");
    expect(setWeatherBreaksAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").textContent).toMatch(/every screen/);

    await click("Keep it running");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setWeatherBreaksAction).not.toHaveBeenCalled();

    await click("Stop weather");
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "Stop weather" }),
      );
    });
    expect(setWeatherBreaksAction).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts it again at once", async () => {
    render(<WeatherSwitch on={false} />);
    expect(screen.getByText("The weather forecast is stopped.")).toBeDefined();

    await click("Start weather");

    expect(setWeatherBreaksAction).toHaveBeenCalledWith(true);
  });

  it("shows why the server refused", async () => {
    vi.mocked(setWeatherBreaksAction).mockResolvedValueOnce({ error: "Choose on or off." });
    render(<WeatherSwitch on={false} />);

    await click("Start weather");

    expect(screen.getByRole("alert").textContent).toContain("Choose on or off.");
  });
});
