import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasManifestFrame } from "../../src/lib/player/canvas-manifest";
import type { ManifestItem } from "../../src/lib/player/manifest";
import type { PlayerBreaks, PlayerState } from "../shared/protocol";
import { App } from "./app";

type Answer = { status: number; body: unknown } | "down" | "hung";

/** What the local agent answers. A test changes it as it goes. */
let agent: { state: Answer; pair: Answer; aired: Answer };
let requests: { path: string; init?: RequestInit }[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
  requests = [];
  agent = {
    state: { status: 200, body: { status: "unpaired", serverUrl: "", connected: true } },
    pair: { status: 200, body: { ok: true } },
    aired: { status: 204, body: null },
  };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push({ path, init });
    const answer = agent[path.slice(1) as keyof typeof agent];
    if (answer === "down") throw new TypeError("Failed to fetch");
    // Given up on as the request's own timeout would.
    if (answer === "hung") {
      return new Promise((_, reject) => setTimeout(() => reject(new TypeError("Timeout")), 10_000));
    }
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
  it("is black and plays nothing while asleep, then plays again", async () => {
    const day = playlist("p1", [image("one")]);
    agent.state = { status: 200, body: { ...(day.body as object), asleep: true } };
    const view = await open();
    await advance(30_000);

    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("[data-idle]")!.textContent).toBe("");
    expect(posted("/state").at(-1)!.init!.headers).toEqual({ "x-lynesign-showing": "idle" });
    expect(reports()).toEqual([]);

    agent.state = day;
    await advance(4_000);
    expect(view.container.querySelector("img")!.getAttribute("src")).toBe("/media/one");
  });

  it("shows the pairing form when unpaired and shows the server's error", async () => {
    agent.state = {
      status: 200,
      body: { status: "unpaired", serverUrl: "http://old.test", connected: true },
    };
    agent.pair = { status: 400, body: { error: "That pairing code was not recognized." } };
    const view = await open();

    const address = view.getByLabelText("Server address") as HTMLInputElement;
    expect(address.value).toBe("http://old.test");
    expect((view.container.firstChild as HTMLElement).style.cursor).toBe("default");

    fireEvent.change(address, { target: { value: " http://signs.test " } });
    // Codes are uppercase and matched exactly, however they are typed.
    fireEvent.change(view.getByLabelText("License code or screen pairing code"), { target: { value: " abc123 " } });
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
    fireEvent.change(view.getByLabelText("License code or screen pairing code"), { target: { value: "ABC123" } });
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
    fireEvent.change(view.getByLabelText("License code or screen pairing code"), { target: { value: "ABC123" } });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    expect(view.getByText("The player did not answer. Try again.")).toBeDefined();
    expect(view.getByRole("button", { name: "Pair" })).toHaveProperty("disabled", false);
  });

  it("fills in the server address it is given and sends a license code as typed", async () => {
    agent.state = {
      status: 200,
      body: {
        status: "unpaired",
        serverUrl: "https://built.test",
        serial: "10000000abcdef01",
        connected: true,
      },
    };
    const view = await open();

    expect((view.getByLabelText("Server address") as HTMLInputElement).value).toBe(
      "https://built.test",
    );
    expect(view.getByText("Serial number: 10000000abcdef01")).toBeDefined();
    fireEvent.change(view.getByLabelText("License code or screen pairing code"), {
      target: { value: "abcd-efgh-jklm" },
    });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    expect(JSON.parse(posted("/pair")[0].init!.body as string)).toEqual({
      serverUrl: "https://built.test",
      pairingCode: "ABCD-EFGH-JKLM",
    });
  });

  it("waits to be set up, with the serial number, until it is given a screen", async () => {
    agent.state = playlist("k1", [image("a")]);
    const view = await open();

    agent.state = {
      status: 200,
      body: { status: "waiting", serial: "10000000abcdef01", connected: true, online: true },
    };
    await advance(2000);

    expect(view.getByText("Waiting to be set up")).toBeDefined();
    expect(view.getByText("Serial number: 10000000abcdef01")).toBeDefined();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.queryByLabelText("Server address")).toBeNull();
    expect((view.container.firstChild as HTMLElement).style.cursor).toBe("none");
    await advance(2000);
    expect(
      new Headers(posted("/state").at(-1)!.init!.headers).get("x-lynesign-showing"),
    ).toBe("idle");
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

  it("shows the breaks on their own when there is nothing to play", async () => {
    const idle = ready("k0", { kind: "idle" });
    agent.state = {
      ...idle,
      body: {
        ...idle.body,
        breaks: {
          everySeconds: 180,
          seconds: 15,
          weather: { unit: "F", days: [] },
          trivia: [],
          spot: false,
          sponsors: [],
          ads: [],
        },
      },
    };

    const view = await open();

    expect(view.queryByTestId("weather-card")).not.toBeNull();
    expect(view.queryByLabelText("LyneSign")).toBeNull();
    // What is on screen is not the idle screen.
    await advance(2000);
    expect(posted("/state").at(-1)!.init!.headers).toEqual({ "x-lynesign-showing": "content" });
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

  const BREAKS: PlayerBreaks = {
    spot: false,
    everySeconds: 15,
    seconds: 5,
    weather: {
      unit: "F",
      days: [],
    },
    trivia: [],
    sponsors: [{ id: "csponsor0000001", logoUrl: "/media/logo1", video: false }],
    ads: [],
  };

  const onBreaks = (contentKey: string, items: ManifestItem[]) => {
    const answer = playlist(contentKey, items);
    return { ...answer, body: { ...answer.body, breaks: BREAKS } };
  };

  it("shows a break, counts it as content and reports its sponsor", async () => {
    agent.state = onBreaks("k1", [image("a")]);
    const view = await open();
    const img = () => view.container.querySelector("img")!;

    // Two turns of 10 seconds pass the 15 between breaks.
    for (let turn = 0; turn < 2; turn++) {
      fireEvent.load(img());
      await advance(10_000);
    }
    expect(view.getByTestId("weather-card")).toBeDefined();
    fireEvent.load(img());
    await advance(4000);
    expect(
      new Headers(posted("/state").at(-1)!.init!.headers).get("x-lynesign-showing"),
    ).toBe("content");
    await advance(1000);

    expect(view.queryByTestId("weather-card")).toBeNull();
    expect(reports().at(-1)).toEqual({
      contentKey: "k1",
      mediaAssetId: null,
      sponsorId: "csponsor0000001",
      startedAt: "2026-03-01T12:00:20.000Z",
      durationSeconds: 5,
    });
  });

  /** A web page needs no load event, so its turns pass by the clock alone. */
  const webPage: ManifestItem = { ...image("w", "https://example.test/", 100), kind: "WEB" };

  /** A second at a time, so that each turn's timer is set as the one before ends. */
  async function pass(seconds: number) {
    for (let i = 0; i < seconds; i++) await advance(1000);
  }

  it("drops breaks once the agent has not answered for 5 minutes, and takes them back", async () => {
    agent.state = onBreaks("k1", [webPage]);
    const view = await open();
    const card = () => view.queryByTestId("weather-card");
    const frame = () => view.container.querySelector("iframe");

    // It hangs: each request is given up on after its timeout.
    const answers = agent.state;
    agent.state = "hung";
    await pass(100);
    expect(card()).not.toBeNull();
    await pass(105);
    expect(card()).not.toBeNull();

    // The third item is on screen as the 5 minutes pass, and stays.
    await pass(94);
    const playing = frame();
    expect(playing).not.toBeNull();
    await pass(2);
    expect(frame()).toBe(playing);
    await pass(9);
    expect(card()).toBeNull();
    expect(frame()).not.toBeNull();

    // The same answer as before is enough to bring them back.
    agent.state = answers;
    await pass(100);
    expect(card()).not.toBeNull();
  });

  it.each<[string, Answer]>([
    ["refuses", "down"],
    ["answers with an error", { status: 500, body: { error: "No." } }],
    ["answers with something else", { status: 200, body: { hello: "there" } }],
  ])("drops breaks when the agent %s for 5 minutes", async (_, answer) => {
    agent.state = onBreaks("k1", [webPage]);
    const view = await open();

    agent.state = answer;
    await pass(310);

    expect(view.queryByTestId("weather-card")).toBeNull();
    expect(view.container.querySelector("iframe")).not.toBeNull();
  });

  it("keeps the time since the last break when the content changes", async () => {
    agent.state = onBreaks("k1", [image("a")]);
    const view = await open();
    fireEvent.load(view.container.querySelector("img")!);
    await advance(10_000);

    agent.state = onBreaks("k2", [image("b")]);
    await advance(2000);
    fireEvent.load(view.container.querySelector("img")!);
    await advance(10_000);

    expect(view.getByTestId("weather-card")).toBeDefined();
  });
});
