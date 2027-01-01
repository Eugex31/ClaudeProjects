import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlayingTile } from "@/lib/dashboard-playing";

import { LocationPie } from "./location-pie";
import { PlayingMosaic } from "./playing-mosaic";

const tile = (over: Partial<PlayingTile> = {}): PlayingTile => ({
  mediaAssetId: "a1",
  name: "Summer promo",
  kind: "IMAGE",
  plays: 1388,
  screens: 5,
  locations: ["Austin", "Dallas", "Houston", "Waco", "Winter Haven"],
  live: true,
  imageUrl: "https://files.test/one.webp",
  previewUrl: null,
  ...over,
});

let reduced = false;
const played = vi.fn(async () => {});
const paused = vi.fn();

beforeEach(() => {
  reduced = false;
  played.mockClear();
  paused.mockClear();
  HTMLMediaElement.prototype.play = played;
  HTMLMediaElement.prototype.pause = paused;
  window.matchMedia = vi.fn(
    () =>
      ({
        matches: reduced,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
});
afterEach(cleanup);

describe("PlayingMosaic", () => {
  it("shows the plays, screens and places of each tile", () => {
    render(<PlayingMosaic tiles={[tile()]} />);

    expect(screen.getByText("Summer promo")).toBeTruthy();
    expect(screen.getByText("1,388 plays on 5 screens")).toBeTruthy();
    expect(screen.getByText("Austin, Dallas, Houston +2")).toBeTruthy();
    expect(screen.getByText("Live")).toBeTruthy();
  });

  it("does not mark an old one live, and says one screen", () => {
    render(<PlayingMosaic tiles={[tile({ live: false, plays: 1, screens: 1 })]} />);

    expect(screen.queryByText("Live")).toBeNull();
    expect(screen.getByText("1 play on 1 screen")).toBeTruthy();
  });

  it("plays a video's preview, muted, with its poster behind it", () => {
    const { container } = render(
      <PlayingMosaic tiles={[tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4" })]} />,
    );

    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("https://files.test/p.mp4");
    expect(video.getAttribute("poster")).toBe("https://files.test/one.webp");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(played).toHaveBeenCalled();
  });

  it("holds still for someone who asks for less motion", () => {
    reduced = true;
    render(
      <PlayingMosaic tiles={[tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4" })]} />,
    );

    expect(played).not.toHaveBeenCalled();
  });

  it("can be paused and started again", () => {
    const { container } = render(
      <PlayingMosaic
        tiles={[
          tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4" }),
          tile({ mediaAssetId: "a2" }),
        ]}
      />,
    );
    const picture = () => container.querySelector("img")!;
    expect(picture().style.animationPlayState).toBe("running");

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));

    expect(paused).toHaveBeenCalled();
    expect(picture().style.animationPlayState).toBe("paused");

    played.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    expect(played).toHaveBeenCalled();
    expect(picture().style.animationPlayState).toBe("running");
  });

  it("starts still for less motion, and plays when asked to", () => {
    reduced = true;
    render(
      <PlayingMosaic tiles={[tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4" })]} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    expect(played).toHaveBeenCalled();
  });

  it("moves to the newest address when the one it holds stops working", () => {
    const first = tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4?sig=1" });
    const { container, rerender } = render(<PlayingMosaic tiles={[first]} />);
    rerender(<PlayingMosaic tiles={[{ ...first, previewUrl: "https://files.test/p.mp4?sig=2" }]} />);

    fireEvent.error(container.querySelector("video")!);

    expect(container.querySelector("video")!.getAttribute("src")).toContain("sig=2");
  });

  it("keeps a preview's address when the page reloads its data", () => {
    const first = tile({ kind: "VIDEO", previewUrl: "https://files.test/p.mp4?sig=1" });
    const { container, rerender } = render(<PlayingMosaic tiles={[first]} />);

    rerender(
      <PlayingMosaic
        tiles={[{ ...first, plays: 1400, previewUrl: "https://files.test/p.mp4?sig=2" }]}
      />,
    );

    expect(container.querySelector("video")!.getAttribute("src")).toContain("sig=1");
    expect(screen.getByText("1,400 plays on 5 screens")).toBeTruthy();
  });

  it("takes a preview that arrives later", () => {
    const first = tile({ kind: "VIDEO" });
    const { container, rerender } = render(<PlayingMosaic tiles={[first]} />);

    rerender(<PlayingMosaic tiles={[{ ...first, previewUrl: "https://files.test/new.mp4" }]} />);

    expect(container.querySelector("video")!.getAttribute("src")).toBe(
      "https://files.test/new.mp4",
    );
  });
});

describe("LocationPie", () => {
  it("lists every location with its plays and share", () => {
    const { container } = render(
      <LocationPie
        byLocation={[
          { name: "Houston", plays: 1200 },
          { name: "Austin", plays: 300 },
          { name: "Other", plays: 100 },
        ]}
      />,
    );

    expect(screen.getByRole("row", { name: /Houston 1,200 75%/ })).toBeTruthy();
    expect(screen.getByRole("row", { name: /Austin 300 19%/ })).toBeTruthy();
    expect(screen.getByRole("row", { name: /Other 100 6%/ })).toBeTruthy();
    expect(container.querySelectorAll("path")).toHaveLength(3);
  });

  it("draws a whole circle for a single location", () => {
    const { container } = render(<LocationPie byLocation={[{ name: "Houston", plays: 4 }]} />);

    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(screen.getByRole("row", { name: /Houston 4 100%/ })).toBeTruthy();
  });
});
