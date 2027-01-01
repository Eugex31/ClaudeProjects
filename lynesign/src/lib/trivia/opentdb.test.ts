/** Collecting from Open Trivia DB, always against made-up answers. */

import { describe, expect, it, vi } from "vitest";

import { collectFrom, type Collected } from "@/lib/trivia/opentdb";

const enc = encodeURIComponent;

/** One question as the service sends it, every text percent-encoded. */
function raw(over: Partial<{ difficulty: string; question: string; right: string; wrong: string[] }> = {}) {
  const { difficulty = "easy", question = "What is 1 + 1?", right = "2", wrong = ["1", "3", "4"] } = over;
  return {
    type: "multiple",
    difficulty,
    category: enc("General Knowledge"),
    question: enc(question),
    correct_answer: enc(right),
    incorrect_answers: wrong.map(enc),
  };
}

/** A service that gives `pages` in turn, then says it has no more. */
function service(...pages: { response_code: number; results?: unknown[] }[]) {
  const asked: string[] = [];
  const get = vi.fn(async (url: string) => {
    asked.push(url);
    const body = url.includes("api_token.php")
      ? { response_code: 0, token: "tok" }
      : (pages.shift() ?? { response_code: 4, results: [] });
    return new Response(JSON.stringify(body), { status: body.response_code === 5 ? 429 : 200 });
  });
  return { asked, get: get as unknown as typeof fetch };
}

async function collect(pages: Parameters<typeof service>, categories = [9]) {
  const { asked, get } = service(...pages);
  const found: Collected[] = [];
  const sleep = vi.fn(async () => {});
  await collectFrom(categories, async (more) => void found.push(...more), {
    get,
    sleep,
    // Leaves the answers as they came: the right one first.
    random: () => 0.9999,
  });
  return { asked, found, sleep };
}

const questionsAsked = (asked: string[]) => asked.filter((url) => url.includes("/api.php"));
const amounts = (asked: string[]) =>
  questionsAsked(asked).map((url) => Number(new URL(url).searchParams.get("amount")));

describe("collectFrom", () => {
  it("asks for one category of multiple choice questions, no faster than every 5 seconds", async () => {
    const { asked, sleep } = await collect([{ response_code: 0, results: [raw()] }]);

    expect(asked[0]).toBe("https://opentdb.com/api_token.php?command=request");
    expect(asked[1]).toBe(
      "https://opentdb.com/api.php?amount=50&category=9&type=multiple&encode=url3986&token=tok",
    );
    expect(sleep.mock.calls.length).toBe(questionsAsked(asked).length);
    expect(sleep).toHaveBeenCalledWith(5500);
  });

  it("decodes the text, and says which answer is right", async () => {
    const { found } = await collect([
      {
        response_code: 0,
        results: [
          raw({ question: "Which is the \"largest\" lake?", right: "Lake Superior ", wrong: ["Huron", "Michigan", "Erie"] }),
        ],
      },
    ]);

    expect(found).toEqual([
      {
        category: 9,
        question: 'Which is the "largest" lake?',
        answers: ["Lake Superior", "Huron", "Michigan", "Erie"],
        correct: 0,
      },
    ]);
  });

  it("shuffles the answers", async () => {
    const { get } = service({ response_code: 0, results: [raw()] });
    const found: Collected[] = [];

    await collectFrom([9], async (more) => void found.push(...more), {
      get,
      sleep: async () => {},
      random: () => 0,
    });

    expect(found[0].answers).not.toEqual(["2", "1", "3", "4"]);
    expect([...found[0].answers].sort()).toEqual(["1", "2", "3", "4"]);
    expect(found[0].answers[found[0].correct]).toBe("2");
  });

  it.each([
    ["a hard one", raw({ difficulty: "hard" })],
    ["a question too long for a screen", raw({ question: "x".repeat(141) })],
    ["an answer too long for a screen", raw({ wrong: ["y".repeat(41), "3", "4"] })],
    ["two answers that are the same", raw({ wrong: ["2", "3", "4"] })],
    ["three answers", raw({ wrong: ["1", "3"] })],
    ["an answer that speaks of its place", raw({ right: "All of the above" })],
    ["text that cannot be decoded", { ...raw(), question: "%E0%A4%A" }],
    ["nothing at all", null],
  ])("leaves out %s", async (_, unfit) => {
    const { found } = await collect([
      { response_code: 0, results: [unfit, raw({ question: "Kept?" })] },
    ]);

    expect(found.map((q) => q.question)).toEqual(["Kept?"]);
  });

  it("asks for fewer when fewer are left, then moves to the next category", async () => {
    const { asked } = await collect([], [9, 22]);

    expect(amounts(asked)).toEqual([50, 25, 12, 6, 3, 1, 50, 25, 12, 6, 3, 1]);
    expect(questionsAsked(asked).at(-1)).toContain("category=22");
  });

  it("waits and asks again when told it asks too fast", async () => {
    const { found } = await collect([{ response_code: 5 }, { response_code: 0, results: [raw()] }]);

    expect(found).toHaveLength(1);
  });

  it("gives up when the service keeps refusing", async () => {
    await expect(collect(Array(9).fill({ response_code: 5 }))).rejects.toThrow("too fast");
    await expect(collect([{ response_code: 2 }])).rejects.toThrow("code 2");
  });

  it("gives up without a token", async () => {
    const get = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;

    await expect(collectFrom([9], async () => {}, { get, sleep: async () => {} })).rejects.toThrow();
  });
});
