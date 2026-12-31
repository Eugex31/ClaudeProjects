import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { SendDialog, UploadRelease, type PiOption } from "@/app/admin/releases/releases-view";
import {
  offerReleaseAction,
  publishReleaseAction,
  startReleaseUploadAction,
} from "@/app/admin/releases/actions";

vi.mock("@/app/admin/releases/actions", () => ({
  startReleaseUploadAction: vi.fn(),
  publishReleaseAction: vi.fn(async () => ({ version: "20261230.1200" })),
  offerReleaseAction: vi.fn(async () => ({ count: 1 })),
}));

const put = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.clearAllMocks();
  // What the Radix checkbox needs under jsdom.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", put);
  put.mockResolvedValue(new Response(null, { status: 200 }));
  vi.mocked(startReleaseUploadAction).mockResolvedValue({
    key: "platform/release-uploads/abc",
    upload: { url: "https://storage.test/put", headers: { "Content-Type": "x/y" } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function click(role: "button" | "checkbox", name: string | RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole(role, { name }));
  });
}

const file = new File(["signed bytes"], "20261230.1200.lsrelease");

async function choose() {
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Release file"), { target: { files: [file] } });
  });
}

describe("uploading a release", () => {
  it("sends the file to storage, then publishes it", async () => {
    render(<UploadRelease />);

    await choose();

    expect(startReleaseUploadAction).toHaveBeenCalledWith(file.size);
    expect(put).toHaveBeenCalledWith("https://storage.test/put", {
      method: "PUT",
      headers: { "Content-Type": "x/y" },
      body: file,
    });
    expect(publishReleaseAction).toHaveBeenCalledWith("platform/release-uploads/abc");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [
      "the size is refused",
      () =>
        vi
          .mocked(startReleaseUploadAction)
          .mockResolvedValue({ error: "A release file is 20 MB at most." }),
      "A release file is 20 MB at most.",
    ],
    [
      "storage refuses the file",
      () => put.mockResolvedValue(new Response(null, { status: 403 })),
      "The file could not be uploaded. Try again.",
    ],
    [
      "the file is not signed",
      () =>
        vi
          .mocked(publishReleaseAction)
          .mockResolvedValueOnce({ error: "That file is not signed by LyneSign." }),
      "That file is not signed by LyneSign.",
    ],
    [
      "the server fails",
      () => vi.mocked(publishReleaseAction).mockRejectedValueOnce(new Error("boom")),
      "The file could not be uploaded. Try again.",
    ],
  ])("says so when %s", async (_label, arrange, message) => {
    arrange();
    render(<UploadRelease />);

    await choose();

    expect(screen.getByRole("alert").textContent).toBe(message);
  });
});

const pis: PiOption[] = [
  { id: "d1", label: "LS-001", detail: "Acme, 20261201.0000" },
  { id: "d2", label: "LS-002", detail: "In stock" },
];

async function open() {
  render(<SendDialog release={{ id: "r1", version: "20261230.1200" }} pis={pis} />);
  await click("button", "Send 20261230.1200");
}

describe("sending a release", () => {
  it("sends to the Pis ticked", async () => {
    await open();
    await click("checkbox", /LS-002/);

    await click("button", "Send release");

    expect(offerReleaseAction).toHaveBeenCalledWith("r1", ["d2"], false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends to all, to install now", async () => {
    await open();
    await click("checkbox", "All Pis");
    await click("checkbox", "Install now");

    await click("button", "Send release");

    expect(offerReleaseAction).toHaveBeenCalledWith("r1", "all", true);
  });

  it("asks for a Pi before sending", async () => {
    await open();

    await click("button", "Send release");

    expect(screen.getByRole("alert").textContent).toBe("Choose a Pi.");
    expect(offerReleaseAction).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's refusal", async () => {
    vi.mocked(offerReleaseAction).mockResolvedValueOnce({
      error: "No Pi in service was chosen.",
    });
    await open();
    await click("checkbox", "All Pis");

    await click("button", "Send release");

    expect(screen.getByRole("alert").textContent).toBe("No Pi in service was chosen.");
  });
});
