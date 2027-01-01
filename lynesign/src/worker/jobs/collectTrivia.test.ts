/** The daily collection, against a made-up Open Trivia DB. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db/root";
import { clearTrivia, question } from "@/test/helpers/trivia";
import { collectTrivia } from "@/worker/jobs/collectTrivia";

const NOW = new Date("2027-01-01T12:00:00Z");
const HOUR = 3_600_000;
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const raw = (text: string) => ({
  type: "multiple",
  difficulty: "easy",
  question: encodeURIComponent(text),
  correct_answer: "A",
  incorrect_answers: ["B", "C", "D"],
});

/** Gives every category one question named after it, unless `down`. */
function service({ down = false, during = async () => {} } = {}) {
  const served = new Set<string>();
  const get = vi.fn(async (url: string) => {
    if (down) return new Response("down", { status: 503 });
    if (url.includes("api_token.php")) {
      return Response.json({ response_code: 0, token: "tok" });
    }
    await during();
    const category = new URL(url).searchParams.get("category")!;
    if (served.has(category)) return Response.json({ response_code: 4, results: [] });
    served.add(category);
    return Response.json({ response_code: 0, results: [raw(`About ${category}?`)] });
  });
  return { get: get as unknown as typeof fetch, calls: get };
}

const run = (now: Date, get: typeof fetch) => collectTrivia(now, { get, sleep: async () => {} });
const texts = async () =>
  (await prisma.triviaQuestion.findMany({ orderBy: { question: "asc" } })).map((q) => q.question);

beforeEach(clearTrivia);
afterEach(clearTrivia);

describe("collectTrivia", () => {
  it("collects the categories that are on to begin with", async () => {
    await run(NOW, service().get);

    expect((await texts()).sort()).toEqual(
      [9, 17, 21, 22, 23, 27].map((id) => `About ${id}?`).sort(),
    );
  });

  it("collects the ticked categories only", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [22] } });

    await run(NOW, service().get);

    expect(await texts()).toEqual(["About 22?"]);
  });

  it("collects once a day, and does not add a question twice", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [22] } });
    await question({ question: "About 22?", category: 22, enabled: false });
    await run(NOW, service().get);

    const soon = service();
    await run(later(23), soon.get);
    const nextDay = service();
    await run(later(25), nextDay.get);

    expect(soon.calls).not.toHaveBeenCalled();
    expect(nextDay.calls).toHaveBeenCalled();
    expect(await prisma.triviaQuestion.findMany()).toMatchObject([{ enabled: false }]);
  });

  it("tries a failed collection again after an hour, not before", async () => {
    await expect(run(NOW, service({ down: true }).get)).rejects.toThrow();

    const soon = service();
    await run(later(0.5), soon.get);
    const afterAnHour = service();
    await run(later(1.1), afterAnHour.get);

    expect(soon.calls).not.toHaveBeenCalled();
    expect(afterAnHour.calls).toHaveBeenCalled();
  });

  /** As saving the categories in Admin does. */
  const choose = (categories: number[]) =>
    prisma.triviaSettings.update({
      where: { id: "platform" },
      data: { categories, attemptedAt: null },
    });

  it("collects at once when the categories are not the ones last collected", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [22] } });
    await run(NOW, service().get);
    await choose([22, 27]);

    await run(later(0.1), service().get);

    expect(await texts()).toEqual(["About 22?", "About 27?"]);
  });

  it("collects again at once when the categories changed while it ran", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [22] } });
    await run(NOW, service({ during: async () => void (await choose([22, 27])) }).get);

    await run(later(0.1), service().get);

    expect(await texts()).toEqual(["About 22?", "About 27?"]);
  });

  it("asks nothing with no category ticked", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [] } });
    const idle = service();

    await run(NOW, idle.get);

    expect(idle.calls).not.toHaveBeenCalled();
  });
});
