import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  deleteCampaignAction,
  saveCampaignAction,
  setCampaignEnabledAction,
  startAdUploadAction,
} from "@/app/admin/network/actions";
import {
  CampaignDialog,
  CampaignTable,
  type CampaignView,
} from "@/app/admin/network/network-view";

vi.mock("@/app/admin/network/actions", () => ({
  startAdUploadAction: vi.fn(async () => ({
    key: "platform/network-uploads/abc",
    upload: { url: "http://files.test/put", headers: { "Content-Type": "image/png" } },
  })),
  saveCampaignAction: vi.fn(async () => ({})),
  setCampaignEnabledAction: vi.fn(async () => ({})),
  deleteCampaignAction: vi.fn(async () => ({})),
}));

const sent = vi.fn(async () => new Response(null));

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
  vi.stubGlobal("fetch", sent);
});

const CUSTOMERS = [
  { id: "o1", name: "Acme" },
  { id: "o2", name: "Bolt" },
];

const vote: CampaignView = {
  id: "n1",
  name: "Vote",
  advertiser: "Friends of Pat",
  kind: "IMAGE",
  mediaUrl: "http://files.test/a.png",
  startsOn: "2026-10-01",
  endsOn: "2026-11-03",
  dates: "1 Oct 2026 to 3 Nov 2026",
  allCustomers: true,
  organizationIds: [],
  who: "All customers",
  states: [],
  enabled: true,
  everyMinutes: 30,
  shown: 1200,
};

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function submit() {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: "Save campaign" }).closest("form")!);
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
function pick(size: number, type = "image/png") {
  const file = new File([new Uint8Array(size)], "ad", { type });
  Object.defineProperty(screen.getByLabelText("Picture or video"), "files", { value: [file] });
  return file;
}

const saved = () => vi.mocked(saveCampaignAction).mock.calls[0][0];

async function openNew() {
  render(<CampaignDialog customers={CUSTOMERS} />);
  await click("Add campaign");
  fill("Name", "Vote");
  fill("Advertiser", "Friends of Pat");
  fill("First day", "2026-10-01");
  fill("Last day", "2026-11-03");
}

describe("adding a network campaign", () => {
  it("uploads the file, then saves the campaign for all customers, everywhere", async () => {
    await openNew();
    const file = pick(40);

    await submit();

    expect(startAdUploadAction).toHaveBeenCalledWith(40, "image/png");
    expect(sent).toHaveBeenCalledWith("http://files.test/put", {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: file,
    });
    expect(saved()).toEqual({
      name: "Vote",
      advertiser: "Friends of Pat",
      startsOn: "2026-10-01",
      endsOn: "2026-11-03",
      who: "all",
      organizationIds: [],
      where: "everywhere",
      states: [],
      everyMinutes: 10,
      uploadKey: "platform/network-uploads/abc",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends how often the ad is to show", async () => {
    await openNew();
    pick(40);
    fill("Show every (minutes)", "45");

    await submit();

    expect(saved()).toMatchObject({ everyMinutes: 45 });
  });

  it("sends the chosen customers and states", async () => {
    await openNew();
    pick(40);
    await choose("Which customers", "Chosen customers");
    fireEvent.click(screen.getByRole("checkbox", { name: "Bolt" }));
    await choose("Where it appears", "Chosen states");
    fireEvent.click(screen.getByRole("checkbox", { name: "Texas" }));

    await submit();

    expect(saved()).toMatchObject({
      who: "chosen",
      organizationIds: ["o2"],
      where: "states",
      states: ["TX"],
    });
  });

  it.each([
    [11 * 1024 * 1024, "image/png", "A picture must be 10 MB or smaller."],
    [10, "text/plain", "The file must be a PNG or JPEG picture or an MP4 video."],
  ])("uploads nothing for a file of %i bytes of %s", async (size, type, message) => {
    await openNew();
    pick(size, type);

    await submit();

    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(startAdUploadAction).not.toHaveBeenCalled();
    expect(saveCampaignAction).not.toHaveBeenCalled();
  });

  it("says so when the upload fails, and saves nothing", async () => {
    sent.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await openNew();
    pick(40);

    await submit();

    expect(screen.getByRole("alert").textContent).toBe(
      "The file could not be uploaded. Try again.",
    );
    expect(saveCampaignAction).not.toHaveBeenCalled();
  });

  it("stays open with the server's reason", async () => {
    vi.mocked(saveCampaignAction).mockResolvedValueOnce({ error: "Choose states." });
    await openNew();
    pick(40);

    await submit();

    expect(screen.getByRole("alert").textContent).toBe("Choose states.");
    expect(screen.getByRole("dialog")).toBeDefined();
  });
});

describe("editing a network campaign", () => {
  it("saves without uploading when no new file is chosen", async () => {
    render(<CampaignDialog customers={CUSTOMERS} campaign={vote} />);
    await click("Edit Vote");
    fill("Name", "Vote early");

    await submit();

    expect(startAdUploadAction).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({
      id: "n1",
      name: "Vote early",
      everyMinutes: 30,
      uploadKey: undefined,
    });
  });
});

describe("the campaign table", () => {
  it("shows each campaign and its total, and switches it off", async () => {
    render(<CampaignTable campaigns={[vote]} customers={CUSTOMERS} />);

    expect(screen.getByText("Friends of Pat")).toBeDefined();
    expect(screen.getByText("All customers")).toBeDefined();
    expect(screen.getByText("Everywhere")).toBeDefined();
    expect(screen.getByText("1,200")).toBeDefined();

    await click("Switch off Vote");

    expect(setCampaignEnabledAction).toHaveBeenCalledWith("n1", false);
  });

  it("shows how often each campaign runs", () => {
    render(<CampaignTable campaigns={[vote]} customers={CUSTOMERS} />);

    expect(screen.getByText("Every 30 min")).toBeDefined();
  });

  it("deletes a campaign once that is confirmed", async () => {
    render(<CampaignTable campaigns={[vote]} customers={CUSTOMERS} />);

    await click("Delete Vote");
    expect(deleteCampaignAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").textContent).toContain("cannot be undone");

    await click("Delete campaign");

    expect(deleteCampaignAction).toHaveBeenCalledWith("n1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open with the reason a campaign was not deleted", async () => {
    vi.mocked(deleteCampaignAction).mockResolvedValueOnce({ error: "That is gone." });
    render(<CampaignTable campaigns={[vote]} customers={CUSTOMERS} />);

    await click("Delete Vote");
    await click("Delete campaign");

    expect(screen.getByRole("alert").textContent).toBe("That is gone.");
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("says so when there are none", () => {
    render(<CampaignTable campaigns={[]} customers={CUSTOMERS} />);

    expect(screen.getByText(/No network campaigns yet/)).toBeDefined();
  });
});
