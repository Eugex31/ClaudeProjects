import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Puzzle } from "./puzzle/make";
import { PuzzleCard } from "./puzzle-card";

const puzzle: Puzzle = { scene: "park", hero: "cat", differences: ["bird", "balloon", "apple"] };

const { innerWidth, innerHeight } = window;
const size = (width: number, height: number) =>
  Object.assign(window, { innerWidth: width, innerHeight: height });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  size(innerWidth, innerHeight);
});

const card = (revealed = false) =>
  render(
    <PuzzleCard
      puzzle={puzzle}
      seconds={20}
      revealed={revealed}
      banner={null}
      onBannerDrawn={() => {}}
    />,
  );

const spot = (side: "left" | "right", id: string) =>
  screen.getByTestId(`picture-${side}`).querySelector(`[data-spot="${id}"]`)!.innerHTML;

describe("PuzzleCard", () => {
  it("asks for the differences between two pictures, which differ where picked", () => {
    card();

    expect(screen.getByRole("img", { name: "Spot the 3 differences" })).toBeDefined();
    for (const id of puzzle.differences) expect(spot("right", id)).not.toBe(spot("left", id));
    // The rest is the same on both sides.
    expect(spot("right", "cloud")).toBe(spot("left", "cloud"));
    expect(spot("right", "flower")).toBe(spot("left", "flower"));
    expect(screen.queryAllByTestId("answer")).toEqual([]);
  });

  it("circles the three on the right-hand picture once revealed", () => {
    card(true);

    const circles = screen.getAllByTestId("answer");
    expect(circles.map((c) => c.getAttribute("data-spot"))).toEqual(puzzle.differences);
    expect(circles.every((c) => screen.getByTestId("picture-right").contains(c))).toBe(true);
  });

  it("leaves the character as it was when the circles come, still holding the balloon", () => {
    const hero = () => screen.getByTestId("picture-right").querySelector("[data-hero]")!.innerHTML;
    const asking = card();
    const before = hero();
    asking.unmount();

    card(true);
    expect(hero()).toBe(before);
  });

  it.each([
    ["a wide", 1920, 1080, 772],
    ["an upright", 1080, 1920, 1520],
  ])("keeps clear of Sponsored By on %s screen", (_, width, height, bannerTop) => {
    size(width, height);
    card();

    const { top, height: tall } = screen.getByTestId("picture-right").parentElement!.style;
    // The label takes 40 px above the banner; 10 more keep them apart.
    expect(parseInt(top, 10) + parseInt(tall, 10)).toBeLessThanOrEqual(bannerTop - 50);
  });

  it("counts the seconds down, and stops at nought", () => {
    card();
    const left = () => screen.getByTestId("countdown").textContent;
    expect(left()).toBe("20");

    act(() => void vi.advanceTimersByTime(1000));
    expect(left()).toBe("19");

    for (let i = 0; i < 30; i++) act(() => void vi.advanceTimersByTime(1000));
    expect(left()).toBe("0");
  });

  it("puts the pictures side by side on a wide screen, and one above the other upright", () => {
    const place = (side: string) => screen.getByTestId(`picture-${side}`).parentElement!.style;

    size(1920, 1080);
    const wide = card();
    expect(place("right").top).toBe(place("left").top);
    wide.unmount();

    size(1080, 1920);
    card();
    expect(place("right").left).toBe(place("left").left);
  });
});
