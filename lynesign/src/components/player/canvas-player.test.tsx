import { act, fireEvent, render } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { CanvasPlayer } from "@/components/player/canvas-player";
import type {
  CanvasManifest,
  CanvasManifestFrame,
  CanvasManifestPanel,
} from "@/lib/player/canvas-manifest";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function textFrame(body: string, durationSeconds = 5): CanvasManifestFrame {
  return { id: body, durationSeconds, kind: "text", text: { body } };
}

function imageFrame(
  id: string,
  mode: string | null = "cover",
  durationSeconds = 5,
): CanvasManifestFrame {
  return {
    id,
    durationSeconds,
    kind: "image",
    image: { url: `https://media.test/${id}.png`, mediaAssetId: id, mode },
  };
}

function webFrame(id: string): CanvasManifestFrame {
  return {
    id,
    durationSeconds: 5,
    kind: "web",
    web: { url: "https://example.test/" },
  };
}

function videoFrame(
  url: string,
  durationSeconds = 600,
  id = "video",
): CanvasManifestFrame {
  return {
    id,
    durationSeconds,
    kind: "video",
    video: { url, mediaAssetId: id, durationSeconds: 20 },
  };
}

function playAlone(
  frames: CanvasManifestFrame[],
  onShown = vi.fn<(frame: CanvasManifestFrame) => void>(),
) {
  const view = render(
    <CanvasPlayer
      manifest={manifest([panel("p1", frames)])}
      width={1920}
      height={1080}
      onShown={onShown}
      fallback={<span>Nothing to show</span>}
    />,
  );
  return {
    ...view,
    onShown,
    shown: () => onShown.mock.calls.map((call) => call[0].id),
    img: () => view.container.querySelector("img"),
    video: () => view.container.querySelector("video"),
    idle: () => view.queryByText("Nothing to show") !== null,
  };
}

/** One second at a time, so that each dwell can arm the next one. */
function pass(seconds: number) {
  for (let second = 0; second < seconds; second++) advance(1000);
}

/** Plays on for `seconds`, with each new picture taking `delay` seconds to load. */
function loadSlowly(
  player: ReturnType<typeof playAlone>,
  delay: number,
  seconds: number,
) {
  let element: Element | null = null;
  let age = 0;
  let visible = 0;
  for (let second = 0; second < seconds; second++) {
    const current = player.img();
    if (current !== element) {
      element = current;
      age = 0;
    }
    pass(1);
    age++;
    if (element?.isConnected && age === delay) fireEvent.load(element);
    if (element?.isConnected && age >= delay) visible++;
  }
  return visible;
}

/** Puts the page in a background tab, or brings it back. */
function setHidden(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  fireEvent(document, new Event("visibilitychange"));
}

function panel(
  id: string,
  frames: CanvasManifestFrame[],
  size: { width?: number; height?: number } = {},
): CanvasManifestPanel {
  return {
    id,
    x: 0,
    y: 0,
    width: size.width ?? 960,
    height: size.height ?? 300,
    zIndex: 0,
    noScroll: false,
    frames,
  };
}

function manifest(panels: CanvasManifestPanel[]): CanvasManifest {
  return {
    id: "c1",
    name: "Lobby",
    revision: 1,
    width: 1920,
    height: 1080,
    background: { color: "#112233", imageUrl: null, mediaAssetId: null },
    panels,
  };
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("CanvasPlayer", () => {
  it("maps every stored image mode to its object-fit", () => {
    const modes = ["cover", "fill", "none", "fit", "contain", "stretch"];
    const { container } = render(
      <CanvasPlayer
        manifest={manifest(
          modes.map((mode) => panel(mode, [imageFrame(mode, mode)])),
        )}
        width={1920}
        height={1080}
      />,
    );

    const fits = [...container.querySelectorAll("img")].map(
      (img) => img.style.objectFit,
    );
    expect(fits).toEqual([
      "cover",
      "fill",
      "none",
      "contain",
      "contain",
      "fill",
    ]);
  });

  it("scales the whole canvas to fit the box", () => {
    const { getByTestId } = render(
      <CanvasPlayer manifest={manifest([])} width={960} height={960} />,
    );

    expect(getByTestId("canvas-stage").style.transform).toBe("scale(0.5)");
    expect(getByTestId("canvas-stage").style.width).toBe("1920px");
    expect(getByTestId("canvas-stage").style.top).toBe("210px");
  });

  it("sizes text from the panel, not the window", () => {
    const { getByText } = render(
      <CanvasPlayer
        manifest={manifest([panel("p1", [textFrame("Hello")])])}
        width={320}
        height={180}
      />,
    );

    expect(getByText("Hello").parentElement?.style.fontSize).toBe("50px");
  });

  it("advances each panel on its own duration", () => {
    const { queryByText } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("a", [textFrame("A1", 5), textFrame("A2", 5)]),
          panel("b", [textFrame("B1", 8), textFrame("B2", 8)]),
        ])}
        width={1920}
        height={1080}
      />,
    );

    advance(5000);
    expect(queryByText("A2")).not.toBeNull();
    expect(queryByText("B1")).not.toBeNull();

    advance(3000);
    expect(queryByText("A2")).not.toBeNull();
    expect(queryByText("B2")).not.toBeNull();
  });

  it("calls onShown after each dwell, including a single-frame panel", () => {
    vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
    const only = textFrame("Only", 10);
    const onShown = vi.fn();
    render(
      <CanvasPlayer
        manifest={manifest([panel("p1", [only])])}
        width={1920}
        height={1080}
        onShown={onShown}
      />,
    );

    advance(10000);
    advance(10000);

    expect(onShown.mock.calls).toEqual([
      [only, new Date("2026-03-01T12:00:00Z"), 10],
      [only, new Date("2026-03-01T12:00:10Z"), 10],
    ]);
  });

  it("skips a frame whose media fails to load", () => {
    const onShown = vi.fn();
    const { container, queryByText } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("p1", [imageFrame("broken"), textFrame("Next")]),
        ])}
        width={1920}
        height={1080}
        onShown={onShown}
      />,
    );

    fireEvent.error(container.querySelector("img")!);
    expect(queryByText("Next")).not.toBeNull();

    advance(5000);
    advance(5000);
    expect(container.querySelector("img")).toBeNull();
    expect(onShown.mock.calls.map((call) => call[0].id)).toEqual([
      "Next",
      "Next",
    ]);
  });

  it("tries failed media again after a minute, without restarting other panels", () => {
    const { container, queryByText } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("a", [imageFrame("only")]),
          panel("b", [textFrame("B1", 50), textFrame("B2", 50)]),
        ])}
        width={1920}
        height={1080}
      />,
    );

    fireEvent.error(container.querySelector("img")!);
    advance(59999);
    expect(container.querySelector("img")).toBeNull();
    advance(1);
    expect(container.querySelector("img")).not.toBeNull();
    expect(queryByText("B2")).not.toBeNull();

    // Still broken: it waits a full minute again rather than retrying at once.
    fireEvent.error(container.querySelector("img")!);
    advance(59999);
    expect(container.querySelector("img")).toBeNull();
    advance(1);
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("recovers a panel whose frames all failed and resumes its rotation", () => {
    const onShown = vi.fn();
    const { container } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("p1", [imageFrame("one"), imageFrame("two")]),
        ])}
        width={1920}
        height={1080}
        onShown={onShown}
      />,
    );

    fireEvent.error(container.querySelector("img")!);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();

    advance(60000);
    expect(container.querySelector("img")).not.toBeNull();
    expect(onShown).not.toHaveBeenCalled();

    fireEvent.load(container.querySelector("img")!);
    advance(5000);
    fireEvent.load(container.querySelector("img")!);
    advance(5000);
    expect(onShown.mock.calls.map((call) => call[0].id).sort()).toEqual([
      "one",
      "two",
    ]);
  });

  it("drops web frames when offline", () => {
    const { container, queryByText } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("p1", [webFrame("w1"), textFrame("Offline")]),
        ])}
        width={1920}
        height={1080}
        online={false}
      />,
    );

    expect(queryByText("Offline")).not.toBeNull();
    advance(5000);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("lets a web frame finish its turn when the connection drops", () => {
    const onShown = vi.fn<(frame: CanvasManifestFrame) => void>();
    const props = {
      manifest: manifest([
        panel("p1", [webFrame("w1"), textFrame("Offline")]),
      ]),
      width: 1920,
      height: 1080,
      onShown,
    };
    const { container, queryByText, rerender } = render(
      <CanvasPlayer {...props} />,
    );

    advance(2000);
    rerender(<CanvasPlayer {...props} online={false} />);
    advance(2999);
    expect(container.querySelector("iframe")).not.toBeNull();
    advance(1);
    expect(queryByText("Offline")).not.toBeNull();
    expect(onShown.mock.calls.map((call) => call[0].id)).toEqual(["w1"]);

    // Its next turn begins without a connection.
    advance(5000);
    expect(container.querySelector("iframe")).toBeNull();
    expect(queryByText("Offline")).not.toBeNull();
  });

  it("keeps a lone web frame to the end of its turn, then shows the fallback", () => {
    const props = {
      manifest: manifest([panel("p1", [webFrame("w1")])]),
      width: 1920,
      height: 1080,
      fallback: <span>Nothing to show</span>,
    };
    const { container, queryByText, rerender } = render(
      <CanvasPlayer {...props} />,
    );

    // The second turn, which looks like the first.
    pass(6);
    rerender(<CanvasPlayer {...props} online={false} />);
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(queryByText("Nothing to show")).toBeNull();

    pass(4);
    expect(container.querySelector("iframe")).toBeNull();
    expect(queryByText("Nothing to show")).not.toBeNull();
  });

  it("shows nothing for a panel left with no playable frame", () => {
    const onShown = vi.fn();
    const { getByTestId } = render(
      <CanvasPlayer
        manifest={manifest([panel("p1", [webFrame("w1")])])}
        width={1920}
        height={1080}
        online={false}
        onShown={onShown}
      />,
    );

    advance(20000);
    expect(getByTestId("canvas-stage").childElementCount).toBe(0);
    expect(onShown).not.toHaveBeenCalled();
  });

  it("holds while paused and returns to the first frame on restart", () => {
    const content = manifest([
      panel("p1", [textFrame("First"), textFrame("Second")]),
    ]);
    const props = { manifest: content, width: 1920, height: 1080 };
    const { queryByText, rerender } = render(<CanvasPlayer {...props} />);

    advance(5000);
    rerender(<CanvasPlayer {...props} playing={false} />);
    advance(20000);
    expect(queryByText("Second")).not.toBeNull();

    rerender(<CanvasPlayer {...props} restartNonce={1} />);
    expect(queryByText("First")).not.toBeNull();
  });

  it("keeps the dwell running when the same content is passed again", () => {
    const content = () =>
      manifest([panel("p1", [textFrame("First"), textFrame("Second")])]);
    const { queryByText, rerender } = render(
      <CanvasPlayer manifest={content()} width={1920} height={1080} />,
    );

    advance(3000);
    rerender(<CanvasPlayer manifest={content()} width={1920} height={1080} />);
    advance(2000);
    expect(queryByText("Second")).not.toBeNull();
  });

  it("shows the fallback only while no panel has anything to show", () => {
    const { container, queryByText } = render(
      <CanvasPlayer
        manifest={manifest([
          panel("a", [imageFrame("one")]),
          panel("b", [webFrame("w1")]),
        ])}
        width={1920}
        height={1080}
        online={false}
        fallback={<span>Nothing to show</span>}
      />,
    );
    expect(queryByText("Nothing to show")).toBeNull();

    fireEvent.error(container.querySelector("img")!);
    expect(queryByText("Nothing to show")).not.toBeNull();

    // Tried again: the fallback stays until there is something to see.
    advance(60000);
    expect(queryByText("Nothing to show")).not.toBeNull();
    fireEvent.load(container.querySelector("img")!);
    expect(queryByText("Nothing to show")).toBeNull();
  });

  it("gives back the decoder of a video frame that leaves the screen", async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    const player = playAlone([videoFrame("/media/v", 5), textFrame("next")]);
    const element = player.video()!;
    pass(5);
    await act(async () => {});

    expect(element.isConnected).toBe(false);
    expect(element.getAttribute("src")).toBeNull();
    expect(load.mock.contexts).toContain(element);
  });

  it("does not start a video over when only the signature of its link changes", () => {
    const content = (url: string) => manifest([panel("p1", [videoFrame(url)])]);
    const size = { width: 1920, height: 1080 };
    const { container, rerender } = render(
      <CanvasPlayer manifest={content("https://media.test/v.mp4?sig=1")} {...size} />,
    );
    const src = () => container.querySelector("video")!.getAttribute("src");

    rerender(<CanvasPlayer manifest={content("https://media.test/v.mp4?sig=2")} {...size} />);
    expect(src()).toBe("https://media.test/v.mp4?sig=1");

    // The old link has run out: the new one is used before the file is given up.
    fireEvent.error(container.querySelector("video")!);
    expect(src()).toBe("https://media.test/v.mp4?sig=2");

    // Another place, such as the copy on the card, is used at once.
    rerender(<CanvasPlayer manifest={content("/media/v")} {...size} />);
    expect(src()).toBe("/media/v");
    fireEvent.error(container.querySelector("video")!);
    expect(container.querySelector("video")).toBeNull();
  });

  it("gives up a video that stops moving, and tries it again later", () => {
    const { container } = render(
      <CanvasPlayer
        manifest={manifest([panel("p1", [videoFrame("/media/v")])])}
        width={1920}
        height={1080}
      />,
    );
    const element = container.querySelector("video")!;
    const reach = (seconds: number) => {
      Object.defineProperty(element, "currentTime", { configurable: true, value: seconds });
      fireEvent.timeUpdate(element);
    };

    // It loops, so going back to the start is movement too.
    for (const seconds of [20, 0.5, 20]) {
      advance(29999);
      reach(seconds);
    }
    expect(container.querySelector("video")).toBe(element);

    advance(30000);
    expect(container.querySelector("video")).toBeNull();
    advance(60000);
    expect(container.querySelector("video")).not.toBeNull();
  });

  it("never reports two short videos that hang, and settles on the fallback", () => {
    const player = playAlone([
      videoFrame("/media/a", 5, "a"),
      videoFrame("/media/b", 5, "b"),
    ]);

    advance(5000);
    expect(player.video()!.getAttribute("src")).toBe("/media/b");
    advance(5000);
    expect(player.idle()).toBe(true);

    // Both are tried again, behind the fallback.
    for (let second = 0; second < 180; second++) {
      pass(1);
      expect(player.idle()).toBe(true);
    }
    expect(player.onShown).not.toHaveBeenCalled();
  });

  it("never reports a hung picture, and settles on the fallback", () => {
    const player = playAlone([imageFrame("hung")]);

    const element = player.img();
    advance(5000);
    expect(player.idle()).toBe(true);
    // Nothing else to show, so it is left to load until the watchdog gives up.
    expect(player.img()).toBe(element);
    pass(25);
    expect(player.img()).toBeNull();

    for (let second = 0; second < 180; second++) {
      pass(1);
      expect(player.idle()).toBe(true);
    }
    expect(player.onShown).not.toHaveBeenCalled();
  });

  it("gives up on a picture with a long dwell that has not loaded in 30 seconds", () => {
    const player = playAlone([imageFrame("hung", "cover", 600)]);

    advance(29999);
    expect(player.img()).not.toBeNull();
    advance(1);
    expect(player.img()).toBeNull();
    expect(player.idle()).toBe(true);
  });

  it("gives up on a hung picture whose link keeps being signed again", () => {
    const content = (signature: number) => {
      const frame = imageFrame("hung", "cover", 600);
      frame.image!.url += `?sig=${signature}`;
      return manifest([panel("p1", [frame])]);
    };
    const size = { width: 1920, height: 1080 };
    const { container, rerender } = render(
      <CanvasPlayer manifest={content(1)} {...size} />,
    );

    advance(20_000);
    rerender(<CanvasPlayer manifest={content(2)} {...size} />);
    advance(10_000);

    expect(container.querySelector("img")).toBeNull();
  });

  it("reports a picture and a video that became visible, every time round", () => {
    const player = playAlone([
      imageFrame("picture"),
      videoFrame("/media/v", 5, "clip"),
    ]);

    for (let round = 0; round < 2; round++) {
      fireEvent.load(player.img()!);
      advance(5000);
      fireEvent.playing(player.video()!);
      advance(5000);
    }

    expect(player.shown()).toEqual(["picture", "clip", "picture", "clip"]);
    expect(player.idle()).toBe(false);
  });

  it("counts a video whose time has advanced as visible", () => {
    const player = playAlone([videoFrame("/media/v", 5, "clip")]);
    const reach = (seconds: number) => {
      Object.defineProperty(player.video()!, "currentTime", {
        configurable: true,
        value: seconds,
      });
      fireEvent.timeUpdate(player.video()!);
    };

    reach(0);
    reach(1);
    advance(5000);

    expect(player.shown()).toEqual(["clip"]);
  });

  it("skips a hung video among healthy frames without reporting it", () => {
    const player = playAlone([videoFrame("/media/v", 5, "hung"), textFrame("Text")]);

    advance(5000);
    expect(player.idle()).toBe(false);
    advance(5000);

    // Its next turn comes only after the retry pause.
    expect(player.video()).toBeNull();
    expect(player.shown()).toEqual(["Text"]);
  });

  it("does not hold time in a background tab against media", () => {
    for (const [frame, selector] of [
      [videoFrame("/media/short", 5, "short"), "video"],
      [videoFrame("/media/long", 600, "long"), "video"],
      [imageFrame("picture", "cover", 600), "img"],
    ] as const) {
      setHidden(false);
      const player = playAlone([frame]);
      const element = () => player.container.querySelector(selector);

      setHidden(true);
      pass(120);
      expect(element()).not.toBeNull();
      expect(player.onShown).not.toHaveBeenCalled();

      // Back in view, the wait starts over.
      setHidden(false);
      pass(29);
      expect(element()).not.toBeNull();
      pass(1);
      expect(element()).toBeNull();
      player.unmount();
    }
  });

  it("does not drop a frame whose turn passed in a background tab", () => {
    const player = playAlone([
      videoFrame("/media/v", 5, "clip"),
      textFrame("Text"),
    ]);

    setHidden(true);
    advance(5000);
    advance(5000);

    expect(player.video()).not.toBeNull();
  });

  it.each([
    [7, 10],
    [8, 10],
    [13, 5],
    [4, 30],
  ])(
    "settles on the fallback when %i hung frames of %i seconds outlast the retry pause",
    (count, seconds) => {
      const player = playAlone(
        Array.from({ length: count }, (_, i) =>
          imageFrame(`hung${i}`, "cover", seconds),
        ),
      );

      pass(count * seconds);
      expect(player.idle()).toBe(true);
      for (let second = 0; second < 600; second++) {
        pass(1);
        expect(player.idle()).toBe(true);
      }
      expect(player.onShown).not.toHaveBeenCalled();
    },
  );

  it.each([
    [5, 6],
    [2, 3],
    [5, 20],
  ])(
    "shows and records a lone picture with a %i second dwell that takes %i seconds to load",
    (dwell, delay) => {
      const player = playAlone([imageFrame("slow", "cover", dwell)]);
      const element = player.img();

      const visible = loadSlowly(player, delay, 100);

      expect(player.img()).toBe(element);
      expect(visible).toBe(100 - delay + 1);
      expect(player.idle()).toBe(false);
      expect(player.shown().length).toBeGreaterThan(5);
    },
  );

  it("records a lone video that starts after its dwell has passed once", () => {
    const player = playAlone([videoFrame("/media/v", 5, "clip")]);
    const element = player.video()!;

    advance(5000);
    expect(player.shown()).toEqual([]);
    advance(1000);
    expect(player.video()).toBe(element);
    fireEvent.playing(element);
    expect(player.idle()).toBe(false);
    advance(4000);

    expect(player.shown()).toEqual(["clip"]);
  });

  it.each([6, 12, 25])(
    "in time shows a picture that takes %i seconds among other frames",
    (delay) => {
      const player = playAlone([imageFrame("slow"), textFrame("Text")]);

      loadSlowly(player, delay, 600);

      expect(
        player.shown().filter((id) => id === "slow").length,
      ).toBeGreaterThan(2);
      expect(player.idle()).toBe(false);
    },
  );

  it("goes back to the set dwell once a slow picture loads in time", () => {
    const player = playAlone([imageFrame("slow"), textFrame("Text", 100)]);

    // Missed once, so it may be waited for longer from now on.
    advance(5000);
    pass(100);
    expect(player.img()).not.toBeNull();
    fireEvent.load(player.img()!);
    advance(5000);

    expect(player.img()).toBeNull();
    expect(player.shown()).toEqual(["Text", "slow"]);
  });

  it("does not cut the frame on screen short when the connection returns", () => {
    const props = {
      manifest: manifest([
        panel("p1", [webFrame("w1"), textFrame("Offline")]),
      ]),
      width: 1920,
      height: 1080,
    };
    const { container, queryByText, rerender } = render(
      <CanvasPlayer {...props} online={false} />,
    );

    rerender(<CanvasPlayer {...props} />);
    expect(queryByText("Offline")).not.toBeNull();
    advance(5000);
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
