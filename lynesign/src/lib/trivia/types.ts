/**
 * The shapes of trivia as a screen is sent it. Types only: the Raspberry Pi
 * player page is built from this file too.
 */

import type { BreakSponsor } from "../breaks/types";

export type TriviaQuestionSent = {
  id: string;
  question: string;
  /** Four, in the order they are shown. */
  answers: string[];
  /** The place of the right one. */
  correct: number;
};

/** A sponsor with its last day, which the Pi holds it to while it is offline. */
export type TriviaSponsor = BreakSponsor & { lastDay: string };

export type TriviaPlan = {
  /** At least this long from one break to the next. */
  everySeconds: number;
  /** How long a break lasts. */
  seconds: number;
  /** Where the screen is, which says what day it is there. */
  timeZone: string;
  /** In the order to ask them. */
  questions: TriviaQuestionSent[];
  /** Whether spot-the-difference puzzles take their turns too. The Pi draws them itself. */
  spot: boolean;
  sponsors: TriviaSponsor[];
};
