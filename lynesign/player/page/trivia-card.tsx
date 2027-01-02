// The trivia card of a break: a question, its four answers and, once it is time,
// which one is right, with our cat beside the heading. The credit line is what
// the questions' license asks for.

import * as React from "react";

import type { TriviaQuestionSent } from "../../src/lib/trivia/types";
import { box, CardStage, type Banner } from "./card-stage";
import { Character } from "./puzzle/character";

const NAVY = "#1b2a45";
const RIGHT = "#1f7a44";
const LETTERS = ["A", "B", "C", "D"];

/** Where each part goes, on the stage of each way up. */
const LAYOUTS = {
  landscape: {
    columns: 2,
    answerSize: 44,
    heading: { left: 660, top: 18, width: 600, height: 164 },
    mascot: { left: 1300, top: 10, width: 130, height: 182 },
    question: { left: 150, top: 196, width: 1620, height: 234 },
    answers: { left: 150, top: 448, width: 1620, height: 274 },
    credit: { left: 150, top: 736, width: 1620, height: 30 },
  },
  portrait: {
    columns: 1,
    answerSize: 46,
    heading: { left: 220, top: 100, width: 600, height: 170 },
    mascot: { left: 860, top: 85, width: 150, height: 210 },
    question: { left: 60, top: 320, width: 960, height: 380 },
    answers: { left: 60, top: 740, width: 960, height: 680 },
    credit: { left: 60, top: 1450, width: 960, height: 30 },
  },
};

const panel: React.CSSProperties = {
  boxSizing: "border-box",
  overflow: "hidden",
  overflowWrap: "anywhere",
  borderRadius: "14px",
  backgroundColor: "#ffffff",
  boxShadow: "0 10px 24px rgba(20, 30, 50, 0.22)",
};

export function TriviaCard({
  question,
  revealed,
  banner,
  onBannerDrawn,
}: {
  question: TriviaQuestionSent;
  /** Whether the right answer is shown. */
  revealed: boolean;
  banner: Banner | null;
  onBannerDrawn: () => void;
}): React.JSX.Element {
  return (
    <CardStage name="trivia" banner={banner} onBannerDrawn={onBannerDrawn}>
      {(way) => {
        const layout = LAYOUTS[way];
        return (
          <>
            <div style={box(layout.heading)}>
              <Heading />
            </div>
            <div style={box(layout.mascot)}>
              <Mascot cheering={revealed} />
            </div>

            <div
              style={{
                ...box(layout.question),
                ...panel,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "12px 40px",
                textAlign: "center",
              }}
            >
              <p
                data-testid="trivia-question"
                // A long one is set smaller, so that it fits.
                style={{
                  margin: 0,
                  fontSize: question.question.length > 70 ? "52px" : "64px",
                  fontWeight: 700,
                }}
              >
                {question.question}
              </p>
            </div>

            <ol
              style={{
                ...box(layout.answers),
                display: "grid",
                gridTemplateColumns: `repeat(${layout.columns}, 1fr)`,
                gridAutoRows: "minmax(0, 1fr)",
                gap: "24px",
                margin: 0,
                padding: 0,
                listStyle: "none",
              }}
            >
              {question.answers.map((answer, i) => (
                <Answer
                  key={i}
                  letter={LETTERS[i]}
                  text={answer}
                  // A long one is set smaller, to fit on two lines.
                  size={answer.length > 24 ? layout.answerSize - 8 : layout.answerSize}
                  revealed={revealed}
                  correct={i === question.correct}
                />
              ))}
            </ol>

            <div
              style={{
                ...box(layout.credit),
                fontSize: "22px",
                textAlign: "right",
                color: "#2f3542",
              }}
            >
              Questions: Open Trivia Database, CC BY-SA 4.0
            </div>
          </>
        );
      }}
    </CardStage>
  );
}

function Answer({
  letter,
  text,
  size,
  revealed,
  correct,
}: {
  letter: string;
  text: string;
  size: number;
  revealed: boolean;
  correct: boolean;
}) {
  const right = revealed && correct;
  return (
    <li
      data-correct={right}
      style={{
        ...panel,
        display: "flex",
        alignItems: "center",
        gap: "24px",
        padding: "2px 24px",
        backgroundColor: right ? RIGHT : "#ffffff",
        color: right ? "#ffffff" : undefined,
        opacity: revealed && !correct ? 0.35 : 1,
        transition: "opacity 400ms, background-color 400ms",
      }}
    >
      <span
        style={{
          display: "flex",
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
          width: "70px",
          height: "70px",
          borderRadius: "50%",
          backgroundColor: right ? "#ffffff" : NAVY,
          color: right ? RIGHT : "#ffffff",
          fontSize: "40px",
          fontWeight: 700,
        }}
      >
        {letter}
      </span>
      <span style={{ flexGrow: 1, fontSize: `${size}px`, fontWeight: 600 }}>{text}</span>
      {right && (
        <svg
          viewBox="0 0 24 24"
          role="img"
          aria-label="Correct answer"
          fill="none"
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ width: "60px", height: "60px", flexShrink: 0 }}
        >
          <path d="M4 12.5l5 5L20 6.5" />
        </svg>
      )}
    </li>
  );
}

/** "Trivia" beside a question mark. Its word keeps its width in any font. */
function Heading() {
  return (
    <svg viewBox="0 0 600 170" role="img" aria-label="Trivia" width="100%" height="100%">
      <circle cx="80" cy="85" r="74" fill="#f3d24b" />
      <text x="80" y="124" textAnchor="middle" fontSize="110" fontWeight="900" fill="#73222a">
        ?
      </text>
      <text
        x="180"
        y="128"
        textLength="400"
        lengthAdjust="spacingAndGlyphs"
        fontSize="120"
        fontWeight="900"
        fill="#2c2a6b"
        stroke="#ffffff"
        strokeWidth="12"
        paintOrder="stroke"
      >
        TRIVIA
      </text>
    </svg>
  );
}

// Thinking, it sways a little. Cheering, it hops.
const MOVES = `
@keyframes mascot-sway { from { transform: rotate(-4deg) } to { transform: rotate(4deg) } }
@keyframes mascot-hop { from { transform: translateY(0) } to { transform: translateY(-14px) } }
`;

function Mascot({ cheering }: { cheering: boolean }) {
  const mood = cheering ? "cheering" : "thinking";
  return (
    <div
      data-testid="mascot"
      data-mood={mood}
      aria-hidden="true"
      style={{
        width: "100%",
        height: "100%",
        transformOrigin: "50% 100%",
        animation: cheering
          ? "mascot-hop 300ms ease-in-out infinite alternate"
          : "mascot-sway 1400ms ease-in-out infinite alternate",
      }}
    >
      <style>{MOVES}</style>
      <svg viewBox="0 0 100 140" width="100%" height="100%" overflow="visible">
        <Character kind="cat" mood={mood} />
      </svg>
    </div>
  );
}
