/**
 * Collects questions from Open Trivia DB (opentdb.com, CC BY-SA 4.0). It takes
 * one request per 5 seconds from an address, 50 questions and one category per
 * request, and with a session token gives each question once.
 */

const BASE = "https://opentdb.com";
const WAIT_MS = 5500;
const TIMEOUT_MS = 20_000;
const PER_REQUEST = 50;
/** How many times in one collection it may say that it is asked too fast. */
const MAX_BUSY = 5;
/** Far more than any category needs, should it never say that it has no more. */
const MAX_REQUESTS = 200;
/** What fits on a screen. */
const MAX_QUESTION = 140;
const MAX_ANSWER = 40;

const SUCCESS = 0;
const NOT_ENOUGH = 1;
const TOKEN_EMPTY = 4;
const TOO_FAST = 5;

export type Collected = {
  category: number;
  question: string;
  answers: string[];
  correct: number;
};

type Reply = { response_code?: unknown; token?: unknown; results?: unknown };

export type CollectOptions = {
  get?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
};

/**
 * Gives `add` every question of the categories, a page at a time, so that what
 * arrived before a failure is kept. Throws when the service cannot be used.
 */
export async function collectFrom(
  categories: number[],
  add: (questions: Collected[]) => Promise<void>,
  {
    get = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random = Math.random,
  }: CollectOptions = {},
): Promise<void> {
  async function ask(path: string): Promise<Reply> {
    const res = await get(`${BASE}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    // It answers 429 with its own code when it is asked too fast.
    if (!res.ok && res.status !== 429) throw new Error(`Open Trivia DB answered ${res.status}`);
    return (await res.json()) as Reply;
  }

  const { token } = await ask("api_token.php?command=request");
  if (typeof token !== "string") throw new Error("Open Trivia DB gave no session token");

  let busy = 0;
  for (const category of categories) {
    let amount = PER_REQUEST;
    for (let request = 0; amount >= 1 && request < MAX_REQUESTS; request++) {
      await sleep(WAIT_MS);
      const reply = await ask(
        `api.php?amount=${amount}&category=${category}&type=multiple&encode=url3986` +
          `&token=${encodeURIComponent(token)}`,
      );
      const code = reply.response_code;
      if (code === SUCCESS && Array.isArray(reply.results) && reply.results.length > 0) {
        await add(reply.results.flatMap((result) => fit(result, category, random) ?? []));
      } else if (code === SUCCESS || code === NOT_ENOUGH || code === TOKEN_EMPTY) {
        // It gives nothing when asked for more than are left.
        amount = Math.floor(amount / 2);
      } else if (code === TOO_FAST) {
        if (++busy > MAX_BUSY) throw new Error("Open Trivia DB says it is asked too fast");
      } else {
        throw new Error(`Open Trivia DB answered code ${String(code)}`);
      }
    }
  }
}

/** One question as a screen can show it, or null when it cannot. */
function fit(result: unknown, category: number, random: () => number): Collected | null {
  const { type, difficulty, question, correct_answer, incorrect_answers } = (result ?? {}) as Record<
    string,
    unknown
  >;
  if (type !== "multiple" || difficulty === "hard") return null;
  if (!Array.isArray(incorrect_answers) || incorrect_answers.length !== 3) return null;

  const text = decoded(question, MAX_QUESTION);
  const answers = [correct_answer, ...incorrect_answers].map((a) => decoded(a, MAX_ANSWER));
  if (text === null || !answers.every((answer) => answer !== null)) return null;
  if (new Set(answers.map((answer) => answer.toLowerCase())).size !== answers.length) return null;
  // Such an answer is wrong once the answers are shuffled.
  if (answers.some((answer) => /of the above/i.test(answer))) return null;

  const right = answers[0];
  for (let i = answers.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [answers[i], answers[j]] = [answers[j], answers[i]];
  }
  return { category, question: text, answers, correct: answers.indexOf(right) };
}

/** The text of a percent-encoded value, or null when it is none or does not fit. */
function decoded(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  try {
    const text = decodeURIComponent(value).trim();
    return text !== "" && text.length <= max ? text : null;
  } catch {
    return null;
  }
}
