// A new puzzle: a scene other than the last one, a character, and three things
// to differ that can each be circled by themselves.

import { HEROES, type Hero } from "./character";
import { SCENES, type SceneName, type Spot } from "./scenes";

export type Puzzle = {
  scene: SceneName;
  hero: Hero;
  /** The ids of what differs. */
  differences: string[];
};

const DIFFERENCES = 3;

export function makePuzzle(last: string | null, random: () => number = Math.random): Puzzle {
  const pick = <T,>(from: readonly T[]) => from[Math.floor(random() * from.length)];
  const scene = pick(SCENES.filter(({ name }) => name !== last));

  const rest = [...scene.spots];
  const picked: Spot[] = [];
  while (picked.length < DIFFERENCES && rest.length > 0) {
    const [next] = rest.splice(Math.floor(random() * rest.length), 1);
    const clear = picked.every(
      (other) => Math.hypot(next.x - other.x, next.y - other.y) > next.r + other.r,
    );
    if (clear) picked.push(next);
  }

  return { scene: scene.name, hero: pick(HEROES), differences: picked.map(({ id }) => id) };
}
