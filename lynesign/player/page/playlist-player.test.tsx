import { act, fireEvent, render, within } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ManifestItem } from "../../src/lib/player/manifest";
import type { PlayerBreaks } from "../shared/protocol";
import { type BreakLog, PlaylistPlayer } from "./playlist-player";

beforeEach(() => {
  // The time between breaks is kept on the clock that never jumps.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function item(
  id: string,
  kind: ManifestItem["kind"],
  durationSeconds: number,
  url = `/media/${id}`,
): ManifestItem {
  return {
    id,
    mediaAssetId: `asset-${id}`,
    kind,
    url,
    durationSeconds,
    mimeType: null,
    width: null,
    height: null,
  };
}

const image = (id: string, seconds = 5, url?: string) => item(id, "IMAGE", seconds, url);
const video = (id: string, seconds = 0, url?: string) => item(id, "VIDEO", seconds, url);
const web = (id: string, seconds = 5) => item(id, "WEB", seconds, `https://${id}.test/`);

const newLog = (): React.RefObject<BreakLog> => ({
  current: { weather: null, turns: 0, ads: new Map(), last: null, asked: new Set(), scene: null },
});

function mount(
  items: ManifestItem[],
  online = true,
  breaks: PlayerBreaks | null = null,
  log = newLog(),
) {
  const onShown = vi.fn();
  const onBreakShown = vi.fn();
  const onAdShown = vi.fn();
  const element = (next: ManifestItem[], nextOnline: boolean, nextBreaks: PlayerBreaks | null) => (
    <PlaylistPlayer
      items={next}
      online={nextOnline}
      onShown={onShown}
      breaks={nextBreaks}
      onBreakShown={onBreakShown}
      onAdShown={onAdShown}
      breakLogRef={log}
    />
  );
  const view = render(element(items, online, breaks));
  const one = <T extends Element>(selector: string) => view.container.querySelector<T>(selector);
  return {
    ...view,
    onShown,
    onBreakShown,
    onAdShown,
    card: () => within(view.container).queryByTestId("weather-card"),
    img: () => one<HTMLImageElement>("img"),
    video: () => one<HTMLVideoElement>("video"),
    frame: () => one<HTMLIFrameElement>("iframe"),
    src: () => one("img, video, iframe")?.getAttribute("src") ?? null,
    idle: () => within(view.container).queryByLabelText("LyneSign") !== null,
    update: (next: ManifestItem[], nextOnline = online, nextBreaks = breaks) =>
      view.rerender(element(next, nextOnline, nextBreaks)),
  };
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function at(element: HTMLVideoElement, seconds: number) {
  Object.defineProperty(element, "currentTime", { configurable: true, value: seconds });
}

/** The clip reaches this position. */
function progress(element: HTMLVideoElement, seconds: number) {
  at(element, seconds);
  fireEvent.timeUpdate(element);
}

function end(element: HTMLVideoElement, seconds: number) {
  at(element, seconds);
  fireEvent.ended(element);
}

/** Gives an element the sizes a browser would know and jsdom does not. */
function sized(element: Element, sizes: Record<string, number>) {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(element, name, { configurable: true, value });
  }
}

/** A 16:9 TV. */
const SCREEN = { clientWidth: 1920, clientHeight: 1080 };

describe("auto adjustment", () => {
  it.each([
    ["a 16:9 picture", 1920, 1080],
    ["a 3174x2246 poster", 3174, 2246],
    ["a 4:3 picture", 1024, 768],
    ["a 21:9 picture", 2560, 1080],
  ])("fills the screen with %s", (_name, width, height) => {
    const player = mount([image("a")]);
    sized(player.img()!, { ...SCREEN, naturalWidth: width, naturalHeight: height });
    fireEvent.load(player.img()!);

    expect(player.img()!.style.objectFit).toBe("fill");
  });

  it.each([
    ["a portrait picture", 1080, 1920],
    ["a square picture", 1000, 1000],
    ["a banner", 3000, 500],
  ])("shows the whole of %s, which stretching would deform", (_name, width, height) => {
    const player = mount([image("a")]);
    sized(player.img()!, { ...SCREEN, naturalWidth: width, naturalHeight: height });
    fireEvent.load(player.img()!);

    expect(player.img()!.style.objectFit).toBe("contain");
  });

  it.each([
    ["an HD TV", 1280, 720, 1920, 1080, "fill"],
    ["a 4K TV", 3840, 2160, 1920, 1080, "fill"],
    ["a 4:3 TV", 1024, 768, 1920, 1080, "fill"],
    ["a portrait TV, a portrait picture", 1080, 1920, 1080, 1920, "fill"],
    ["a portrait TV, a landscape picture", 1080, 1920, 1920, 1080, "contain"],
  ])("goes by the shape of %s", (_name, screenWidth, screenHeight, width, height, fit) => {
    const player = mount([image("a")]);
    sized(player.img()!, {
      clientWidth: screenWidth,
      clientHeight: screenHeight,
      naturalWidth: width,
      naturalHeight: height,
    });
    fireEvent.load(player.img()!);

    expect(player.img()!.style.objectFit).toBe(fit);
  });

  it("adjusts videos by the same rule", () => {
    const player = mount([video("a")]);
    sized(player.video()!, { ...SCREEN, videoWidth: 1276, videoHeight: 896 });
    fireEvent.loadedMetadata(player.video()!);

    expect(player.video()!.style.objectFit).toBe("fill");
  });

  it("works out each item afresh", () => {
    const player = mount([image("a", 5), image("b", 5)]);
    sized(player.img()!, { ...SCREEN, naturalWidth: 1920, naturalHeight: 1080 });
    fireEvent.load(player.img()!);
    advance(5000);

    expect(player.src()).toBe("/media/b");
    expect(player.img()!.style.objectFit).toBe("contain");
  });
});

// A Pi has video memory for only a few decoders. One that is kept by a video
// which has left the screen leaves the next video black.
describe("a video's decoder", () => {
  it("is given back as soon as the video's turn is over", async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    const player = mount([video("a"), video("b")]);
    const first = player.video()!;
    end(first, 10);
    await act(async () => {});

    expect(first.getAttribute("src")).toBeNull();
    // Emptying takes effect on the next load.
    expect(load.mock.contexts).toContain(first);
    expect(player.video()!.getAttribute("src")).toBe("/media/b");
    load.mockRestore();
  });

  it("stays with a video that React mounts twice, as it does in development", async () => {
    const view = render(
      <React.StrictMode>
        <PlaylistPlayer
          items={[video("a")]}
          online
          onShown={vi.fn()}
          breaks={null}
          onBreakShown={vi.fn()}
          onAdShown={vi.fn()}
          breakLogRef={newLog()}
        />
      </React.StrictMode>,
    );
    await act(async () => {});

    expect(view.container.querySelector("video")!.getAttribute("src")).toBe("/media/a");
  });
});

describe("PlaylistPlayer", () => {
  it("shows each item for its duration and loops", () => {
    const player = mount([image("a", 5), image("b", 8)]);

    expect(player.src()).toBe("/media/a");
    fireEvent.load(player.img()!);
    advance(4999);
    expect(player.src()).toBe("/media/a");
    advance(1);
    expect(player.src()).toBe("/media/b");
    fireEvent.load(player.img()!);
    advance(8000);
    expect(player.src()).toBe("/media/a");
  });

  it("starts the dwell when the picture is on screen", () => {
    const player = mount([image("a", 5), image("b", 5)]);

    advance(20000);
    fireEvent.load(player.img()!);
    advance(4999);
    expect(player.src()).toBe("/media/a");
    advance(1);
    expect(player.onShown).toHaveBeenCalledWith(
      image("a", 5),
      new Date("2026-03-01T12:00:20Z"),
      5,
    );
  });

  it("plays a zero-duration video to its end", () => {
    const player = mount([video("v"), image("a")]);

    const element = player.video()!;
    expect(element.muted).toBe(true);
    expect(element.autoplay).toBe(true);
    expect(element.loop).toBe(false);
    fireEvent.playing(element);
    for (let seconds = 10; seconds <= 100; seconds += 10) {
      advance(10000);
      progress(element, seconds);
    }
    expect(player.video()).toBe(element);

    end(element, 100.2);
    expect(player.src()).toBe("/media/a");
    expect(player.onShown.mock.calls).toEqual([
      [video("v"), new Date("2026-03-01T12:00:00Z"), 100],
    ]);
  });

  it("ends a video at the duration set for it", () => {
    const player = mount([video("v", 10), image("a")]);

    fireEvent.playing(player.video()!);
    progress(player.video()!, 9.9);
    expect(player.src()).toBe("/media/v");
    progress(player.video()!, 10.1);
    expect(player.src()).toBe("/media/a");
    expect(player.onShown.mock.calls.map((call) => [call[0].id, call[2]])).toEqual([["v", 10]]);
  });

  const lasting = (element: HTMLVideoElement, seconds: number) =>
    Object.defineProperty(element, "duration", { configurable: true, value: seconds });

  // The server rounds the length it measured, so the limit can fall just short.
  it("lets a video end by itself when its limit is within a second of its length", () => {
    const player = mount([video("v", 10), image("a")]);
    const element = player.video()!;
    lasting(element, 10.9);

    fireEvent.playing(element);
    progress(element, 10.2);
    progress(element, 10.8);
    expect(player.video()).toBe(element);
    end(element, 10.9);

    expect(player.src()).toBe("/media/a");
    expect(player.onShown).toHaveBeenCalledTimes(1);
  });

  it("cuts a video that has more than a second left at its limit", () => {
    const player = mount([video("v", 10), image("a")]);
    lasting(player.video()!, 11.5);

    fireEvent.playing(player.video()!);
    progress(player.video()!, 10.1);

    expect(player.src()).toBe("/media/a");
  });

  it("moves on from a video that stops just before its end", () => {
    const player = mount([video("v", 10), image("a")]);
    lasting(player.video()!, 10.5);

    fireEvent.playing(player.video()!);
    progress(player.video()!, 10.2);
    advance(30000);

    expect(player.src()).toBe("/media/a");
    expect(player.onShown.mock.calls.map((call) => [call[0].id, call[2]])).toEqual([["v", 10]]);
  });

  it("reports each finished item, including a single item that repeats", () => {
    const only = image("a", 5);
    const player = mount([only]);

    fireEvent.load(player.img()!);
    advance(5000);
    fireEvent.load(player.img()!);
    advance(5000);

    expect(player.onShown.mock.calls).toEqual([
      [only, new Date("2026-03-01T12:00:00Z"), 5],
      [only, new Date("2026-03-01T12:00:05Z"), 5],
    ]);
  });

  it("starts a single video again each time it ends", () => {
    const player = mount([video("v")]);

    const first = player.video()!;
    end(first, 7);
    const second = player.video()!;
    expect(second).not.toBe(first);
    end(second, 7);

    expect(player.onShown).toHaveBeenCalledTimes(2);
  });

  it("skips an item that fails to load", () => {
    const player = mount([image("broken"), image("b")]);

    fireEvent.error(player.img()!);
    expect(player.src()).toBe("/media/b");
    expect(player.onShown).not.toHaveBeenCalled();

    // The next round tries it again.
    fireEvent.load(player.img()!);
    advance(5000);
    expect(player.src()).toBe("/media/broken");
  });

  it("skips a video that fails to play", () => {
    const player = mount([video("broken"), image("b")]);

    fireEvent.error(player.video()!);

    expect(player.src()).toBe("/media/b");
    expect(player.onShown).not.toHaveBeenCalled();
  });

  it("gives up on a picture that neither loads nor fails", () => {
    const player = mount([image("stuck"), image("b")]);

    advance(29999);
    expect(player.src()).toBe("/media/stuck");
    advance(1);
    expect(player.src()).toBe("/media/b");
    expect(player.onShown).not.toHaveBeenCalled();
  });

  it("gives up on a video that never starts", () => {
    const player = mount([video("stuck"), image("b")]);

    advance(30000);

    expect(player.src()).toBe("/media/b");
    expect(player.onShown).not.toHaveBeenCalled();
  });

  it("moves on from a video that stops part way, and reports what played", () => {
    const player = mount([video("v"), image("b")]);

    const element = player.video()!;
    fireEvent.playing(element);
    progress(element, 12);
    advance(20000);
    // Still sending events, but the picture no longer moves.
    progress(element, 12);
    advance(9999);
    expect(player.src()).toBe("/media/v");
    advance(1);

    expect(player.src()).toBe("/media/b");
    expect(player.onShown.mock.calls.map((call) => [call[0].id, call[2]])).toEqual([["v", 12]]);
  });

  it("shows web items in a frame for their duration and reports them", () => {
    const player = mount([web("w", 7), image("a")]);

    expect(player.frame()!.getAttribute("src")).toBe("https://w.test/");
    advance(7000);
    expect(player.src()).toBe("/media/a");
    expect(player.onShown).toHaveBeenCalledWith(web("w", 7), new Date("2026-03-01T12:00:00Z"), 7);
  });

  it("skips web items when offline", () => {
    const player = mount([web("w"), image("a")], false);

    expect(player.src()).toBe("/media/a");
    fireEvent.load(player.img()!);
    advance(5000);
    expect(player.src()).toBe("/media/a");
    expect(player.frame()).toBeNull();
  });

  it("lets a web item finish its turn when the connection drops", () => {
    const items = [web("w", 60), image("a")];
    const player = mount(items);

    advance(1000);
    const frame = player.frame();
    player.update(items, false);

    expect(player.frame()).toBe(frame);
    expect(player.idle()).toBe(false);
    advance(59000);
    expect(player.src()).toBe("/media/a");
    expect(player.onShown).toHaveBeenCalledWith(web("w", 60), new Date("2026-03-01T12:00:00Z"), 60);
    // Its next turn would begin without a connection, so it gets none.
    fireEvent.load(player.img()!);
    advance(5000);
    expect(player.src()).toBe("/media/a");
  });

  it("shows the idle screen once a lone web item has finished offline", () => {
    const items = [web("w")];
    const player = mount(items);

    advance(1000);
    player.update(items, false);
    expect(player.frame()).not.toBeNull();
    expect(player.idle()).toBe(false);

    advance(4000);
    expect(player.src()).toBeNull();
    expect(player.idle()).toBe(true);
    advance(60000);
    expect(player.src()).toBeNull();

    player.update(items, true);
    expect(player.frame()).not.toBeNull();
    expect(player.idle()).toBe(false);
  });

  it("shows the idle screen when nothing is playable", () => {
    expect(mount([]).idle()).toBe(true);

    const items = [web("w")];
    const player = mount(items, false);
    expect(player.idle()).toBe(true);
    expect(player.src()).toBeNull();

    player.update(items, true);
    expect(player.frame()).not.toBeNull();
  });

  it("shows the idle screen when every item fails, and keeps trying", () => {
    const player = mount([image("a"), image("b")]);

    fireEvent.error(player.img()!);
    expect(player.idle()).toBe(false);
    fireEvent.error(player.img()!);
    expect(player.idle()).toBe(true);
    expect(player.src()).toBeNull();

    advance(10000);
    expect(player.src()).toBe("/media/a");
    // Idle stays up until something can be seen.
    expect(player.idle()).toBe(true);
    fireEvent.error(player.img()!);
    fireEvent.error(player.img()!);

    advance(10000);
    fireEvent.load(player.img()!);
    expect(player.idle()).toBe(false);
    advance(5000);
    expect(player.src()).toBe("/media/b");
    expect(player.idle()).toBe(false);
  });

  it("finishes the turn with the link it started with and takes the new one next time", () => {
    const player = mount([image("a", 10, "http://files.test/a?sig=1")]);
    const element = player.img()!;
    fireEvent.load(element);
    advance(6000);

    player.update([image("a", 10, "/media/a")]);
    expect(player.img()).toBe(element);
    expect(player.src()).toBe("http://files.test/a?sig=1");

    advance(4000);
    expect(player.onShown).toHaveBeenCalledTimes(1);
    expect(player.src()).toBe("/media/a");
  });

  it("carries on with what followed an item that left the list", () => {
    const player = mount([image("a"), image("b"), image("c")]);
    fireEvent.load(player.img()!);
    advance(5000);
    expect(player.src()).toBe("/media/b");

    player.update([image("a"), image("c")]);
    fireEvent.load(player.img()!);
    advance(5000);

    expect(player.src()).toBe("/media/c");
  });
});

describe("breaks", () => {
  const breaks = (sponsorIds = ["acme"], everySeconds = 180): PlayerBreaks => ({
    everySeconds,
    seconds: 15,
    weather: {
      unit: "F",
      days: [{ label: "Mon", high: 57, low: 47, icon: "cloud", condition: "Mostly Cloudy" }],
    },
    trivia: [],
    spot: false,
    sponsors: sponsorIds.map((id) => ({ id, logoUrl: `/media/${id}`, video: false })),
    ads: [],
  });
  const items = [image("a", 100), image("b", 100)];
  type Player = ReturnType<typeof mount>;

  const load = (player: Player) => fireEvent.load(player.img()!);
  /** The picture on screen has its whole turn. */
  function show(player: Player, seconds = 100) {
    load(player);
    advance(seconds * 1000);
  }

  it("shows the card after the item that passes the time, then carries on", () => {
    const player = mount(items, true, breaks());
    show(player);
    expect(player.card()).toBeNull();
    load(player);

    // Due at 180 seconds, but an item is never cut short.
    advance(99_999);
    expect(player.card()).toBeNull();
    expect(player.src()).toBe("/media/b");
    advance(1);

    expect(player.card()).not.toBeNull();
    // A break is content on screen, not idle.
    expect(player.idle()).toBe(false);
    expect(player.src()).toBe("/media/acme");
    load(player);
    advance(14_999);
    expect(player.card()).not.toBeNull();
    expect(player.onBreakShown).not.toHaveBeenCalled();
    advance(1);

    expect(player.card()).toBeNull();
    expect(player.src()).toBe("/media/a");
    expect(player.onBreakShown.mock.calls).toEqual([
      ["acme", new Date("2026-03-01T12:03:20Z"), 15],
    ]);
    expect(player.onShown).toHaveBeenCalledTimes(2);
  });

  it("counts the time between breaks from the end of the last one", () => {
    const player = mount(items, true, breaks());
    show(player);
    show(player);
    advance(15_000);

    show(player);
    expect(player.card()).toBeNull();
    show(player);
    expect(player.card()).not.toBeNull();
  });

  it("breaks into a single looping video only between its plays", () => {
    const player = mount([video("v")], true, breaks());

    for (let play = 1; play <= 9; play++) {
      expect(player.card()).toBeNull();
      advance(20_000);
      end(player.video()!, 20);
    }

    expect(player.card()).not.toBeNull();
    expect(player.video()).toBeNull();
    advance(15_000);
    expect(player.src()).toBe("/media/v");
  });

  it("stops further breaks, without restarting the item, when they are switched off", () => {
    const player = mount(items, true, breaks());
    show(player);
    load(player);
    advance(50_000);
    const element = player.img();

    player.update(items, true, null);
    expect(player.img()).toBe(element);
    advance(50_000);
    expect(player.card()).toBeNull();
    for (let turn = 0; turn < 5; turn++) show(player);
    expect(player.card()).toBeNull();
  });

  it("ends the card when the weather goes while it is up", () => {
    const player = mount(items, true, breaks());
    show(player);
    show(player);
    load(player);
    advance(4000);

    player.update(items, true, null);

    expect(player.card()).toBeNull();
    expect(player.src()).toBe("/media/a");
    expect(player.onBreakShown.mock.calls).toEqual([
      ["acme", new Date("2026-03-01T12:03:20Z"), 4],
    ]);
    advance(15_000);
    expect(player.onBreakShown).toHaveBeenCalledTimes(1);
  });

  it("keeps the card to its time and sponsor when the plan changes under it", () => {
    const player = mount(items, true, breaks());
    show(player);
    show(player);
    load(player);
    advance(10_000);

    const changed = breaks(["bolt"]);
    changed.weather!.days[0].high = 58;
    player.update(items, true, { ...changed, seconds: 60 });

    expect(player.card()!.textContent).toContain("58°F");
    expect(player.src()).toBe("/media/acme");
    advance(5000);
    expect(player.card()).toBeNull();
    expect(player.onBreakShown.mock.calls[0][0]).toBe("acme");
  });

  it("gives sponsors their turns", () => {
    const player = mount([image("a", 10)], true, breaks(["acme", "bolt"], 10));
    const logos = [];

    for (let round = 0; round < 3; round++) {
      show(player, 10);
      logos.push(player.src());
      load(player);
      advance(15_000);
    }

    expect(logos).toEqual(["/media/acme", "/media/bolt", "/media/acme"]);
    expect(player.onBreakShown.mock.calls.map((call) => call[0])).toEqual([
      "acme",
      "bolt",
      "acme",
    ]);
  });

  it("remembers the time and the turn across a change of content", () => {
    const log = newLog();
    const both = breaks(["acme", "bolt"]);
    const first = mount(items, true, both, log);
    show(first);
    first.unmount();

    const second = mount([image("c", 100)], true, both, log);
    show(second);
    expect(second.src()).toBe("/media/acme");
    second.unmount();

    // A change that cuts the card short does not bring the next one forward.
    const third = mount(items, true, both, log);
    show(third);
    expect(third.card()).toBeNull();
    show(third);
    expect(third.src()).toBe("/media/bolt");
  });

  it("shows the weather with no banner, and records nothing, with no sponsor", () => {
    const player = mount(items, true, breaks([]));
    show(player);
    show(player);

    expect(player.img()).toBeNull();
    advance(15_000);
    expect(player.src()).toBe("/media/a");
    expect(player.onBreakShown).not.toHaveBeenCalled();
  });

  it.each([
    ["cannot be drawn", (logo: HTMLImageElement) => fireEvent.error(logo)],
    ["has not been drawn", () => {}],
  ])("records nothing for a logo that %s", (_, fail) => {
    const player = mount(items, true, breaks());
    show(player);
    show(player);

    fail(player.img()!);
    advance(15_000);

    expect(player.card()).toBeNull();
    expect(player.onBreakShown).not.toHaveBeenCalled();
  });

  it("does not follow an item that could not be played", () => {
    const player = mount([image("a", 100), image("broken", 100)], true, breaks(["acme"], 101));
    show(player);
    advance(5000);

    fireEvent.error(player.img()!);

    expect(player.card()).toBeNull();
    expect(player.src()).toBe("/media/a");
  });

});

describe("nothing of its own to play", () => {
  type Ad = PlayerBreaks["ads"][number];
  const ad = (id: string, everySeconds: number): Ad => ({
    id,
    kind: "IMAGE",
    url: `/media/${id}`,
    everySeconds,
  });
  const ask = (id: string) => ({
    id,
    question: `Question ${id}?`,
    answers: ["North", "South", "East", "West"],
    correct: 1,
  });
  const breaks = (over: Partial<PlayerBreaks> = {}): PlayerBreaks => ({
    everySeconds: 180,
    seconds: 15,
    weather: { unit: "F", days: [] },
    trivia: [],
    spot: false,
    sponsors: [],
    ads: [],
    ...over,
  });
  type Player = ReturnType<typeof mount>;

  /** What is on screen: "weather", a question, an ad's file or "logo". */
  function now(player: Player) {
    const asked = player.container.querySelector('[data-testid="trivia-question"]');
    if (asked) return asked.textContent;
    if (player.card()) return "weather";
    return player.idle() ? "logo" : player.src()!.slice(7);
  }

  /** What is on screen at the start of each of `turns` spans of 15 seconds. */
  function watch(player: Player, turns: number) {
    const seen: (string | null)[] = [];
    for (let turn = 0; turn < turns; turn++) {
      seen.push(now(player));
      if (player.img()) fireEvent.load(player.img()!);
      advance(15_000);
    }
    return seen;
  }

  it("shows the weather at once and goes on showing it", () => {
    const player = mount([], true, breaks());

    expect(watch(player, 3)).toEqual(["weather", "weather", "weather"]);
  });

  it("takes the weather and the questions in turn, one after another", () => {
    const player = mount([], true, breaks({ trivia: [ask("1"), ask("2")] }));

    expect(watch(player, 4)).toEqual(["weather", "Question 1?", "weather", "Question 2?"]);
  });

  it("counts each banner it shows and gives the sponsors their turns", () => {
    const sponsors = ["acme", "bolt"].map((id) => ({
      id,
      logoUrl: `/media/${id}`,
      video: false,
    }));
    const player = mount([], true, breaks({ sponsors }));

    watch(player, 3);

    expect(player.onBreakShown.mock.calls.map(([id]) => id)).toEqual(["acme", "bolt", "acme"]);
  });

  it("shows a campaign at its own minutes among the rest", () => {
    const player = mount([], true, breaks({ ads: [ad("vote", 45)] }));

    expect(watch(player, 6)).toEqual(["vote", "weather", "weather", "vote", "weather", "weather"]);
    expect(player.onAdShown.mock.calls.map(([id]) => id)).toEqual(["vote", "vote"]);
  });

  it("waits on the logo between the showings of a campaign that is all there is", () => {
    const player = mount([], true, breaks({ weather: null, ads: [ad("vote", 45)] }));

    expect(watch(player, 5)).toEqual(["vote", "logo", "logo", "vote", "logo"]);
  });

  it("shows the breaks while offline with only web pages to play", () => {
    const player = mount([web("site")], false, breaks());

    expect(now(player)).toBe("weather");
  });

  it("lets a web page that went offline finish its turn first", () => {
    const player = mount([web("site", 5)], true, breaks());

    player.update([web("site", 5)], false);

    expect(player.card()).toBeNull();
    advance(5_000);
    expect(player.card()).not.toBeNull();
  });

  it("goes back to the content once there is some, and waits its minutes for a break", () => {
    const player = mount([], true, breaks({ seconds: 15 }));
    player.update([image("a", 10)]);
    expect(player.card()).not.toBeNull();

    advance(15_000);

    expect(player.src()).toBe("/media/a");
    fireEvent.load(player.img()!);
    advance(10_000);
    expect(player.card()).toBeNull();
  });

  it("shows the logo with no breaks at all", () => {
    const player = mount([], true, null);

    expect(watch(player, 2)).toEqual(["logo", "logo"]);
  });
});

describe("network ads", () => {
  type Ad = PlayerBreaks["ads"][number];
  const ad = (id: string, kind: Ad["kind"] = "IMAGE", everySeconds = 10): Ad => ({
    id,
    kind,
    url: `/media/${id}`,
    everySeconds,
  });
  const weather: PlayerBreaks["weather"] = { unit: "F", days: [] };
  const withAds = (ads: Ad[], withWeather = true): PlayerBreaks => ({
    everySeconds: 10,
    seconds: 15,
    weather: withWeather ? weather : null,
    trivia: [],
    spot: false,
    sponsors: [],
    ads,
  });
  type Player = ReturnType<typeof mount>;

  /** The content picture has its whole turn, after which a break is due. */
  function show(player: Player) {
    fireEvent.load(player.img()!);
    advance(10_000);
  }
  /** The break on screen runs out. */
  function sit(player: Player) {
    if (player.img()) fireEvent.load(player.img()!);
    advance(15_000);
  }

  /** What follows each of `rounds` content items: "weather", an ad's file, or null. */
  function gaps(player: Player, rounds: number) {
    const seen: (string | null)[] = [];
    for (let round = 0; round < rounds; round++) {
      show(player);
      const isBreak = player.card() !== null || player.src() !== "/media/a";
      seen.push(player.card() ? "weather" : isBreak ? player.src()!.slice(7) : null);
      if (isBreak) sit(player);
    }
    return seen;
  }
  const content = [image("a", 10)];

  it("shows a campaign it has just received at the next gap, then after its minutes", () => {
    const player = mount(content, true, withAds([ad("one", "IMAGE", 30)], false));

    // Shown at 10 s, so due again at 40 s: the gaps after it are at 35 and 45 s.
    expect(gaps(player, 4)).toEqual(["one", null, "one", null]);
  });

  it("runs each campaign by its own minutes, whatever the others do", () => {
    const often = ad("often", "IMAGE", 60);
    const seldom = ad("seldom", "IMAGE", 200);
    const player = mount(content, true, withAds([often, seldom], false));
    const started: Record<string, number[]> = { often: [], seldom: [] };

    const begin = Date.now();
    while (Date.now() - begin < 1_200_000) {
      show(player);
      if (player.src() === "/media/a") continue;
      started[player.src()!.slice(7)].push((Date.now() - begin) / 1000);
      sit(player);
    }

    // Never early, and late by no more than an item and the other's turn.
    for (const [every, times] of [
      [60, started.often],
      [200, started.seldom],
    ] as const) {
      const apart = times.slice(1).map((time, i) => time - times[i]);
      expect(Math.min(...apart)).toBeGreaterThanOrEqual(every);
      expect(Math.max(...apart)).toBeLessThanOrEqual(every + 35);
    }
    expect(started.often.length).toBeGreaterThanOrEqual(13);
    expect(started.seldom.length).toBe(6);
  });

  it("puts one thing between two items, the longest waiting first", () => {
    const ads = [ad("one", "IMAGE", 1), ad("two", "IMAGE", 1), ad("three", "IMAGE", 1)];
    const player = mount(content, true, withAds(ads, false));

    // Never two in a row: each round begins with the content back on screen.
    expect(gaps(player, 5)).toEqual(["one", "two", "three", "one", "two"]);
  });

  it("gives the weather its own time, with campaigns running", () => {
    const player = mount(content, true, {
      ...withAds([ad("one", "IMAGE", 600)]),
      everySeconds: 30,
    });

    // The ad at 10 s; the weather 30 s from the start, then 30 s after it ended.
    expect(gaps(player, 6)).toEqual(["one", "weather", null, null, "weather", null]);
  });

  it("shows an ad again at the next gap when a change of content cut it short", () => {
    const log = newLog();
    const breaks = withAds([ad("one", "IMAGE", 600)], false);
    const first = mount(content, true, breaks, log);
    show(first);
    expect(first.src()).toBe("/media/one");
    first.unmount();

    const second = mount(content, true, breaks, log);
    expect(gaps(second, 2)).toEqual(["one", null]);
  });

  it("makes an ad that cannot be shown wait its minutes", () => {
    const player = mount(content, true, withAds([ad("one", "IMAGE", 600)], false));
    show(player);
    fireEvent.error(player.img()!);

    expect(gaps(player, 3)).toEqual([null, null, null]);
  });

  it("remembers when each campaign showed across a change of content", () => {
    const log = newLog();
    const breaks = withAds([ad("one", "IMAGE", 600)], false);
    const first = mount(content, true, breaks, log);
    expect(gaps(first, 1)).toEqual(["one"]);
    first.unmount();

    const second = mount(content, true, breaks, log);
    expect(gaps(second, 3)).toEqual([null, null, null]);
  });

  it("shows ads alone where there is no weather, and reports each", () => {
    const player = mount([image("a", 10)], true, withAds([ad("one")], false));
    show(player);

    expect(player.card()).toBeNull();
    expect(player.src()).toBe("/media/one");
    expect(player.idle()).toBe(false);
    fireEvent.load(player.img()!);
    advance(14_999);
    expect(player.onAdShown).not.toHaveBeenCalled();
    advance(1);

    expect(player.src()).toBe("/media/a");
    expect(player.onAdShown.mock.calls).toEqual([["one", new Date("2026-03-01T12:00:10Z"), 15]]);
    expect(player.onBreakShown).not.toHaveBeenCalled();
  });

  it("plays a video ad to its end", () => {
    const player = mount([image("a", 10)], true, withAds([ad("v", "VIDEO")], false));
    show(player);

    const clip = player.video()!;
    fireEvent.playing(clip);
    progress(clip, 20);
    end(clip, 20);

    expect(player.src()).toBe("/media/a");
    expect(player.onAdShown.mock.calls).toEqual([["v", new Date("2026-03-01T12:00:10Z"), 20]]);
  });

  it("cuts a long video ad at a minute", () => {
    const player = mount([image("a", 10)], true, withAds([ad("v", "VIDEO")], false));
    show(player);

    const clip = player.video()!;
    sized(clip, { duration: 90 });
    fireEvent.playing(clip);
    progress(clip, 60);

    expect(player.src()).toBe("/media/a");
    expect(player.onAdShown.mock.calls[0][2]).toBe(60);
  });

  it("goes back to the content, recording nothing, when an ad cannot be shown", () => {
    const player = mount([image("a", 10)], true, withAds([ad("one")], false));
    show(player);

    fireEvent.error(player.img()!);

    expect(player.src()).toBe("/media/a");
    expect(player.onAdShown).not.toHaveBeenCalled();
  });
});

describe("trivia", () => {
  const ask = (id: string) => ({
    id,
    question: `Question ${id}?`,
    answers: ["North", "South", "East", "West"],
    correct: 1,
  });
  const weather: PlayerBreaks["weather"] = { unit: "F", days: [] };
  const withTrivia = (over: Partial<PlayerBreaks> = {}): PlayerBreaks => ({
    everySeconds: 10,
    seconds: 15,
    weather,
    trivia: [ask("1"), ask("2"), ask("3")],
    spot: false,
    sponsors: [],
    ads: [],
    ...over,
  });
  const content = [image("a", 10)];
  type Player = ReturnType<typeof mount>;

  const question = (player: Player) =>
    player.container.querySelector('[data-testid="trivia-question"]')?.textContent ?? null;
  const answered = (player: Player) =>
    player.container.querySelector('[data-correct="true"]') !== null;

  /** The content picture has its whole turn, after which a break is due. */
  function show(player: Player) {
    fireEvent.load(player.img()!);
    advance(10_000);
  }

  /** What follows each of `rounds` content items. */
  function gaps(player: Player, rounds: number, lasts = 15_000) {
    const seen: (string | null)[] = [];
    for (let round = 0; round < rounds; round++) {
      show(player);
      seen.push(question(player) ?? (player.card() ? "weather" : null));
      advance(lasts);
    }
    return seen;
  }

  it("takes turns with the weather, asking each question once before any again", () => {
    const player = mount(content, true, withTrivia());

    expect(gaps(player, 8)).toEqual([
      "weather",
      "Question 1?",
      "weather",
      "Question 2?",
      "weather",
      "Question 3?",
      "weather",
      "Question 1?",
    ]);
  });

  it("comes at every break on a screen with no weather", () => {
    const player = mount(content, true, withTrivia({ weather: null }));

    expect(gaps(player, 4)).toEqual(["Question 1?", "Question 2?", "Question 3?", "Question 1?"]);
  });

  it("leaves every break to the weather with no questions", () => {
    const player = mount(content, true, withTrivia({ trivia: [] }));

    expect(gaps(player, 2)).toEqual(["weather", "weather"]);
  });

  it("never asks the same question twice in a row when the questions change", () => {
    const player = mount(content, true, withTrivia({ weather: null, trivia: [ask("1")] }));
    show(player);
    advance(15_000);

    player.update(content, true, withTrivia({ weather: null, trivia: [ask("1"), ask("2")] }));

    expect(gaps(player, 3)).toEqual(["Question 2?", "Question 1?", "Question 2?"]);
  });

  it("shows the right answer for the last third of the break", () => {
    const player = mount(content, true, withTrivia({ weather: null }));
    show(player);

    advance(9_900);
    expect(answered(player)).toBe(false);
    advance(200);
    expect(answered(player)).toBe(true);
    advance(5_000);
    expect(question(player)).toBeNull();
  });

  it("lasts 12 seconds even when breaks are shorter", () => {
    const player = mount(content, true, withTrivia({ weather: null, seconds: 6 }));
    show(player);

    advance(7_900);
    expect(answered(player)).toBe(false);
    advance(200);
    expect(answered(player)).toBe(true);
    advance(3_800);
    expect(question(player)).not.toBeNull();
    advance(200);
    expect(question(player)).toBeNull();
  });

  it("leaves the weather as short as breaks are set", () => {
    const player = mount(content, true, withTrivia({ trivia: [], seconds: 6 }));
    show(player);

    advance(6_000);

    expect(player.card()).toBeNull();
  });

  it("keeps the question it began with when a new set arrives", () => {
    const player = mount(content, true, withTrivia({ weather: null }));
    show(player);

    player.update(content, true, withTrivia({ weather: null, trivia: [ask("9")] }));

    expect(question(player)).toBe("Question 1?");
  });

  it("reports a sponsor shown on a question, and sponsors take turns across both", () => {
    const sponsors = [
      { id: "acme", logoUrl: "/media/acme", video: false },
      { id: "bolt", logoUrl: "/media/bolt", video: false },
    ];
    const player = mount(content, true, withTrivia({ sponsors }));

    for (let round = 0; round < 2; round++) {
      show(player);
      fireEvent.load(player.container.querySelector('[data-testid="banner"] img')!);
      advance(15_000);
    }

    expect(player.onBreakShown.mock.calls.map(([id, , seconds]) => [id, seconds])).toEqual([
      ["acme", 15],
      ["bolt", 15],
    ]);
  });
});

describe("spot the difference", () => {
  const ask = (id: string) => ({
    id,
    question: `Question ${id}?`,
    answers: ["North", "South", "East", "West"],
    correct: 1,
  });
  const breaks = (over: Partial<PlayerBreaks> = {}): PlayerBreaks => ({
    everySeconds: 10,
    seconds: 15,
    weather: { unit: "F", days: [] },
    trivia: [ask("1"), ask("2")],
    spot: true,
    sponsors: [],
    ads: [],
    ...over,
  });
  const content = [image("a", 10)];
  type Player = ReturnType<typeof mount>;

  const puzzle = (player: Player) =>
    player.container.querySelector('[data-testid="puzzle-card"]');
  const circles = (player: Player) =>
    player.container.querySelectorAll('[data-testid="answer"]').length;

  function now(player: Player) {
    if (puzzle(player)) return "puzzle";
    const asked = player.container.querySelector('[data-testid="trivia-question"]');
    if (asked) return asked.textContent;
    return player.card() ? "weather" : null;
  }

  /** What follows each of `rounds` content items, each break left to run out. */
  function gaps(player: Player, rounds: number) {
    const seen: (string | null)[] = [];
    for (let round = 0; round < rounds; round++) {
      fireEvent.load(player.img()!);
      advance(10_000);
      seen.push(now(player));
      advance(puzzle(player) ? 20_000 : 15_000);
    }
    return seen;
  }

  it("takes its turn after the weather and a question", () => {
    const player = mount(content, true, breaks());

    expect(gaps(player, 6)).toEqual([
      "weather",
      "Question 1?",
      "puzzle",
      "weather",
      "Question 2?",
      "puzzle",
    ]);
  });

  it("takes turns with whichever of the others there is", () => {
    const noWeather = mount(content, true, breaks({ weather: null }));
    expect(gaps(noWeather, 4)).toEqual(["Question 1?", "puzzle", "Question 2?", "puzzle"]);
    noWeather.unmount();

    const alone = mount(content, true, breaks({ weather: null, trivia: [] }));
    expect(gaps(alone, 2)).toEqual(["puzzle", "puzzle"]);
  });

  it("stays 20 seconds, with the three circled for the last third", () => {
    const player = mount(content, true, breaks({ weather: null, trivia: [] }));
    fireEvent.load(player.img()!);
    advance(10_000);

    advance(12_999);
    expect(circles(player)).toBe(0);
    advance(1);
    expect(circles(player)).toBe(3);
    advance(6_999);
    expect(puzzle(player)).not.toBeNull();
    advance(1);
    expect(puzzle(player)).toBeNull();
  });

  it("counts for the sponsor on the banner", () => {
    const sponsors = [{ id: "acme", logoUrl: "/media/acme", video: false }];
    const player = mount(content, true, breaks({ weather: null, trivia: [], sponsors }));
    fireEvent.load(player.img()!);
    advance(10_000);
    fireEvent.load(player.img()!);

    advance(20_000);

    expect(player.onBreakShown.mock.calls.map(([id, , seconds]) => [id, seconds])).toEqual([
      ["acme", 20],
    ]);
  });

  it("comes round on a screen with nothing else to play", () => {
    const player = mount([], true, breaks({ trivia: [] }));

    const seen = [now(player)];
    advance(15_000);
    seen.push(now(player));
    advance(20_000);
    seen.push(now(player));

    expect(seen).toEqual(["weather", "puzzle", "weather"]);
  });
});
