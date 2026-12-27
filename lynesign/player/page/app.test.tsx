import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasManifestFrame } from "../../src/lib/player/canvas-manifest";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { PlayerState } from "../shared/protocol";
import { App } from "./app";

type Answer = { status: number; body: unknown } | "down";

/** What the local agent answers. A test changes it as it goes. */
let agent: { state: Answer; pair: Answer; aired: Answer };
let requests: { path: string; init?: RequestInit }[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
  requests = [];
  agent = {
    state: { status: 200, body: { status: "unpaired", serverUrl: "" } },
    pair: { status: 200, body: { ok: true } },
    aired: { status: 204, body: null },
  };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push({ path, init });
    const answer = agent[path.slice(1) as keyof typeof agent];
    if (answer === "down") throw new TypeError("Failed to fetch");
    const text = JSON.stringify(answer.body);
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open() {
  const view = render(<App />);
  await advance(0);
  return view;
}

const posted = (path: string) => requests.filter((request) => request.path === path);
const reports = () => posted("/aired").map((request) => JSON.parse(request.init!.body as string));

function image(id: string, url = `/media/${id}`, durationSeconds = 10): ManifestItem {
  return {
    id,
    mediaAssetId: `asset-${id}`,
    kind: "IMAGE",
    url,
    durationSeconds,
    mimeType: null,
    width: null,
    height: null,
  };
}

function ready(contentKey: string, content: Extract<PlayerState, { status: "ready" }>["content"]) {
  return { status: 200, body: { status: "ready", online: true, contentKey, content } };
}

const playlist = (contentKey: string, items: ManifestItem[]) =>
  ready(contentKey, { kind: "playlist", items });

function canvas(contentKey: string, frames: CanvasManifestFrame[]) {
  return ready(contentKey, {
    kind: "canvas",
    canvas: {
      id: "c1",
      name: "Lobby",
      revision: 1,
      width: 1920,
      height: 1080,
      background: { color: "#112233", imageUrl: null, mediaAssetId: null },
      panels: frames.map((frame, index) => ({
        id: `p${index}`,
        x: index * 100,
        y: 0,
        width: 100,
        height: 100,
        zIndex: 0,
        noScroll: false,
        frames: [frame],
      })),
    },
  });
}

const picture: CanvasManifestFrame = {
  id: "f-image",
  durationSeconds: 5,
  kind: "image",
  image: { url: "/media/asset-picture", mediaAssetId: "asset-picture", mode: "cover" },
};

describe("App", () => {
  it("shows the pairing form when unpaired and shows the server's error", async () => {
    agent.state = { status: 200, body: { status: "unpaired", serverUrl: "http://old.test" } };
    agent.pair = { status: 400, body: { error: "That pairing code was not recognized." } };
    const view = await open();

    const address = view.getByLabelText("Server address") as HTMLInputElement;
    expect(address.value).toBe("http://old.test");
    expect((view.container.firstChild as HTMLElement).style.cursor).toBe("default");

    fireEvent.change(address, { target: { value: " http://signs.test " } });
    // Codes are uppercase and matched exactly, however they are typed.
    fireEvent.change(view.getByLabelText("Pairing code"), { target: { value: " abc123 " } });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    expect(view.getByText("That pairing code was not recognized.")).toBeDefined();
    const [request] = posted("/pair");
    expect(request.init!.method).toBe("POST");
    expect(new Headers(request.init!.headers).get("x-lynesign-player")).toBe("1");
    expect(JSON.parse(request.init!.body as string)).toEqual({
      serverUrl: "http://signs.test",
      pairingCode: "ABC123",
    });

    // Polling does not clear what was typed.
    await advance(4000);
    expect(address.value).toBe("http://signs.test");
  });

  it("asks for http:// or https:// in the server address", async () => {
    const view = await open();

    fireEvent.change(view.getByLabelText("Server address"), { target: { value: "signs.test" } });
    fireEvent.change(view.getByLabelText("Pairing code"), { target: { value: "ABC123" } });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    expect(
      view.getByText("Enter the server address, starting with http:// or https://."),
    ).toBeDefined();
    expect(posted("/pair")).toEqual([]);
  });

  it("says so when the player does not answer a pairing", async () => {
    agent.pair = "down";
    const view = await open();

    fireEvent.change(view.getByLabelText("Server address"), {
      target: { value: "https://signs.test" },
    });
    fireEvent.change(view.getByLabelText("Pairing code"), { target: { value: "ABC123" } });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    expect(view.getByText("The player did not answer. Try again.")).toBeDefined();
    expect(view.getByRole("button", { name: "Pair" })).toHaveProperty("disabled", false);
  });

  it("shows the idle screen with no cursor until there is something to play", async () => {
    agent.state = "down";
    const view = await open();

    expect(view.getByLabelText("LyneSign")).toBeDefined();
    expect((view.container.firstChild as HTMLElement).style.cursor).toBe("none");

    agent.state = ready("k0", { kind: "idle" });
    await advance(2000);
    expect(view.getByLabelText("LyneSign")).toBeDefined();
  });

  it("tells the agent on each poll whether it shows content or the idle screen", async () => {
    const said = () =>
      new Headers(posted("/state").at(-1)!.init!.headers).get("x-lynesign-showing");
    // One poll at a time, so that the screen is drawn between them as in a browser.
    const polls = async (count: number) => {
      for (let i = 0; i < count; i++) await advance(2000);
    };
    const view = await open();
    await polls(1);
    expect(said()).toBe("idle");

    agent.state = playlist("k1", [image("a")]);
    await polls(2);
    expect(said()).toBe("content");

    // Every file has failed, and the idle screen is up.
    fireEvent.error(view.container.querySelector("img")!);
    await polls(1);
    expect(said()).toBe("idle");

    agent.state = canvas("k2", [picture]);
    await polls(2);
    expect(said()).toBe("content");
    fireEvent.error(view.container.querySelector("img")!);
    await polls(1);
    expect(said()).toBe("idle");

    agent.state = ready("k3", { kind: "idle" });
    await polls(2);
    expect(said()).toBe("idle");
  });

  it("does not restart playback while contentKey is unchanged", async () => {
    agent.state = playlist("k1", [image("a", "http://files.test/a?sig=1"), image("b")]);
    const view = await open();
    const element = view.container.querySelector("img")!;
    fireEvent.load(element);
    await advance(6000);

    // The file has arrived on the card, so its link changed.
    agent.state = playlist("k1", [image("a"), image("b")]);
    await advance(2000);
    expect(view.container.querySelector("img")).toBe(element);
    expect(posted("/state").length).toBeGreaterThan(3);
    await advance(2000);
    expect(view.container.querySelector("img")!.getAttribute("src")).toBe("/media/b");

    agent.state = playlist("k2", [image("c")]);
    await advance(2000);
    expect(view.container.querySelector("img")!.getAttribute("src")).toBe("/media/c");
  });

  it("keeps playing when the agent stops answering", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    agent.state = playlist("k1", [image("a"), image("b")]);
    agent.aired = "down";
    const view = await open();
    const src = () => view.container.querySelector("img")?.getAttribute("src");

    for (const answer of ["down", { status: 500, body: { error: "No." } }] as const) {
      agent.state = answer;
      fireEvent.load(view.container.querySelector("img")!);
      await advance(10000);
      expect(src()).toBe("/media/b");
      fireEvent.load(view.container.querySelector("img")!);
      await advance(10000);
      expect(src()).toBe("/media/a");
    }

    // A refused report, and an answer that is not a state, change nothing either.
    agent.aired = { status: 500, body: { error: "The card is full." } };
    agent.state = { status: 200, body: { hello: "there" } };
    fireEvent.load(view.container.querySelector("img")!);
    await advance(10000);
    expect(src()).toBe("/media/b");
    expect(posted("/aired")).toHaveLength(5);
  });

  it("reports a finished playlist item with its content key", async () => {
    agent.state = playlist("k1", [image("a")]);
    const view = await open();

    fireEvent.load(view.container.querySelector("img")!);
    await advance(10000);

    expect(reports()).toEqual([
      {
        contentKey: "k1",
        mediaAssetId: "asset-a",
        startedAt: "2026-03-01T12:00:00.000Z",
        durationSeconds: 10,
      },
    ]);
    const [request] = posted("/aired");
    expect(request.init!.method).toBe("POST");
    expect(new Headers(request.init!.headers).get("x-lynesign-player")).toBe("1");
  });

  it("reports media airings and not text, clock or web frames", async () => {
    agent.state = canvas("k1", [
      { id: "f-text", durationSeconds: 5, kind: "text", text: { body: "Welcome" } },
      {
        id: "f-clock",
        durationSeconds: 5,
        kind: "clock",
        clock: {
          showDate: false,
          showTime: true,
          showSeconds: false,
          label: null,
          timeZone: null,
          style: 0,
        },
      },
      { id: "f-web", durationSeconds: 5, kind: "web", web: { url: "https://example.test/" } },
      picture,
    ]);
    const view = await open();
    expect(view.getByText("Welcome")).toBeDefined();

    fireEvent.load(view.container.querySelector("img")!);
    await advance(5000);

    expect(reports()).toEqual([
      {
        contentKey: "k1",
        mediaAssetId: "asset-picture",
        startedAt: "2026-03-01T12:00:00.000Z",
        durationSeconds: 5,
      },
    ]);
  });

  it("shows the idle screen while nothing on a canvas can be shown", async () => {
    agent.state = canvas("k1", [picture]);
    const view = await open();
    expect(view.queryByLabelText("LyneSign")).toBeNull();

    fireEvent.error(view.container.querySelector("img")!);
    expect(view.getByLabelText("LyneSign")).toBeDefined();

    await advance(60000);
    fireEvent.load(view.container.querySelector("img")!);
    expect(view.queryByLabelText("LyneSign")).toBeNull();
  });

  it("fits the canvas to the window as it is now", async () => {
    agent.state = canvas("k1", [picture]);
    const view = await open();

    vi.stubGlobal("innerWidth", 960);
    vi.stubGlobal("innerHeight", 540);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    expect(view.getByTestId("canvas-stage").style.transform).toBe("scale(0.5)");
  });

  it("recovers from content it cannot draw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    agent.state = ready("k1", { kind: "playlist", items: [null as unknown as ManifestItem] });
    const view = await open();
    expect(view.getByLabelText("LyneSign")).toBeDefined();

    agent.state = playlist("k1", [image("a")]);
    await advance(12000);

    expect(view.container.querySelector("img")).not.toBeNull();
  });
});
