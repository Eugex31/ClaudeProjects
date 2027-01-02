import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HEROES } from "./character";
import { makePuzzle } from "./make";
import { HEIGHT, SCENES, WIDTH } from "./scenes";

/** The same numbers every run, spread over 0 to 1. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

const drawn = (node: React.ReactNode) => renderToStaticMarkup(<svg>{node}</svg>);

describe.each(SCENES)("the $name scene", ({ spots }) => {
  it("has at least 8 things that can differ, each under its own name", () => {
    expect(spots.length).toBeGreaterThanOrEqual(8);
    expect(new Set(spots.map((spot) => spot.id)).size).toBe(spots.length);
  });

  it.each(spots)("draws $id differently, with a circle on the picture over it", (spot) => {
    expect(drawn(spot.right)).not.toBe(drawn(spot.left));
    // Seen from across a room: a tenth of the picture's height at least.
    expect(spot.r * 2).toBeGreaterThanOrEqual(HEIGHT / 10);
    expect(spot.x - spot.r).toBeGreaterThanOrEqual(0);
    expect(spot.x + spot.r).toBeLessThanOrEqual(WIDTH);
    expect(spot.y - spot.r).toBeGreaterThanOrEqual(0);
    expect(spot.y + spot.r).toBeLessThanOrEqual(HEIGHT);
  });
});

describe("makePuzzle", () => {
  const puzzles = () => {
    const random = seeded(1);
    let last: string | null = null;
    return Array.from({ length: 600 }, () => {
      const puzzle = makePuzzle(last, random);
      const before = last;
      last = puzzle.scene;
      return { puzzle, before };
    });
  };

  it("picks 3 differences whose circles do not overlap", () => {
    for (const { puzzle } of puzzles()) {
      const scene = SCENES.find((s) => s.name === puzzle.scene)!;
      const picked = puzzle.differences.map((id) => scene.spots.find((s) => s.id === id)!);

      expect(new Set(puzzle.differences).size).toBe(3);
      for (const a of picked) {
        for (const b of picked) {
          if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
        }
      }
    }
  });

  it("never gives the same scene twice in a row, and gives them all", () => {
    const made = puzzles();

    expect(made.filter(({ puzzle, before }) => puzzle.scene === before)).toEqual([]);
    expect(new Set(made.map(({ puzzle }) => puzzle.scene)).size).toBe(SCENES.length);
    expect(new Set(made.map(({ puzzle }) => puzzle.hero))).toEqual(new Set(HEROES));
    // Every difference gets its turn.
    const used = new Set(made.flatMap(({ puzzle }) => puzzle.differences.map((id) => `${puzzle.scene} ${id}`)));
    expect(used.size).toBe(SCENES.reduce((sum, scene) => sum + scene.spots.length, 0));
  });
});
