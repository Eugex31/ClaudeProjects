import { act, fireEvent, render, within } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ManifestItem } from "../../src/lib/player/manifest";
import { PlaylistPlayer } from "./playlist-player";

beforeEach(() => {
  vi.useFakeTimers();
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

function mount(items: ManifestItem[], online = true) {
  const onShown = vi.fn();
  const view = render(<PlaylistPlayer items={items} online={online} onShown={onShown} />);
  const one = <T extends Element>(selector: string) => view.container.querySelector<T>(selector);
  return {
    ...view,
    onShown,
    img: () => one<HTMLImageElement>("img"),
    video: () => one<HTMLVideoElement>("video"),
    frame: () => one<HTMLIFrameElement>("iframe"),
    src: () => one("img, video, iframe")?.getAttribute("src") ?? null,
    idle: () => within(view.container).queryByLabelText("LyneSign") !== null,
    update: (next: ManifestItem[], nextOnline = online) =>
      view.rerender(<PlaylistPlayer items={next} online={nextOnline} onShown={onShown} />),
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
        <PlaylistPlayer items={[video("a")]} online onShown={vi.fn()} />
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
