import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TriviaCard } from "./trivia-card";

const question = {
  id: "q1",
  question: "Which planet is closest to the Sun?",
  answers: ["Venus", "Mercury", "Mars", "Earth"],
  correct: 1,
};

const { innerWidth, innerHeight } = window;
const size = (width: number, height: number) =>
  Object.assign(window, { innerWidth: width, innerHeight: height });
afterEach(() => size(innerWidth, innerHeight));

function card(revealed = false) {
  return render(
    <TriviaCard question={question} revealed={revealed} banner={null} onBannerDrawn={() => {}} />,
  );
}

const answers = () => screen.getAllByRole("listitem");

describe("TriviaCard", () => {
  it("asks the question with four lettered answers, and credits the source", () => {
    card();

    expect(screen.getByRole("img", { name: "Trivia" })).toBeDefined();
    expect(screen.getByTestId("trivia-question").textContent).toBe(question.question);
    expect(answers().map((a) => a.textContent)).toEqual([
      "AVenus",
      "BMercury",
      "CMars",
      "DEarth",
    ]);
    expect(screen.getByText(/Open Trivia Database.*CC BY-SA 4\.0/)).toBeDefined();
    expect(screen.queryByLabelText("Correct answer")).toBeNull();
  });

  it("marks the right answer and fades the others once it is revealed", () => {
    card(true);

    expect(answers().map((a) => a.dataset.correct)).toEqual(["false", "true", "false", "false"]);
    expect(answers().map((a) => a.style.opacity)).toEqual(["0.35", "1", "0.35", "0.35"]);
    expect(screen.getByLabelText("Correct answer").closest("li")).toBe(answers()[1]);
  });

  it("puts the answers two by two on a wide screen, and under another on an upright one", () => {
    size(1920, 1080);
    const wide = card();
    expect(screen.getByRole("list").style.gridTemplateColumns).toBe("repeat(2, 1fr)");
    wide.unmount();

    size(1080, 1920);
    card();
    expect(screen.getByRole("list").style.gridTemplateColumns).toBe("repeat(1, 1fr)");
  });

  it("shows the sponsor's banner", () => {
    render(
      <TriviaCard
        question={question}
        revealed={false}
        banner={{ url: "/media/b", video: false }}
        onBannerDrawn={() => {}}
      />,
    );

    expect(screen.getByRole("img", { name: "Sponsor banner" }).getAttribute("src")).toBe("/media/b");
    expect(screen.getByText("Sponsored By")).toBeDefined();
  });

  it("has the cat thinking beside the heading, and cheering once the answer shows", () => {
    const asking = card();
    expect(screen.getByTestId("mascot").dataset.mood).toBe("thinking");
    asking.unmount();

    card(true);
    expect(screen.getByTestId("mascot").dataset.mood).toBe("cheering");
  });
});
