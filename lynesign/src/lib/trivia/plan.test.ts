/** The trivia a screen is sent. It needs no weather. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db/root";
import { logger } from "@/lib/logging";
import { storage } from "@/lib/storage";
import { triviaPlanFor } from "@/lib/trivia/plan";
import { clearBreaks, sponsor, winterHaven } from "@/test/helpers/breaks";
import { makeOrg } from "@/test/helpers/orgs";
import { clearTrivia, question } from "@/test/helpers/trivia";

/** 9 PM on 28 December in New York, already the 29th in UTC. */
const NOW = new Date("2026-12-29T02:00:00Z");
const day = (date: string) => new Date(`${date}T00:00:00Z`);

/** A screen with no weather: its location was never matched to a place. */
async function screenAt(location: Partial<Prisma.LocationUncheckedCreateInput> = {}) {
  const { org } = await makeOrg();
  const { id: locationId } = await winterHaven(org.id, {
    matchedPlace: null,
    latitude: null,
    longitude: null,
    timeZone: "America/New_York",
    ...location,
  });
  return prisma.screen.create({ data: { organizationId: org.id, locationId, name: "Lobby" } });
}

beforeEach(async () => {
  await clearBreaks();
  await clearTrivia();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await clearBreaks();
  await clearTrivia();
});

describe("triviaPlanFor", () => {
  const noPuzzles = () =>
    prisma.triviaSettings.create({
      data: { id: "platform", categories: [9], spotDifference: false },
    });

  it("says puzzles are on, also with no questions to ask", async () => {
    await sponsor();

    const plan = await triviaPlanFor(await screenAt(), NOW);

    expect(plan).toMatchObject({ spot: true, questions: [], sponsors: [{ lastDay: expect.any(String) }] });
  });

  it("says puzzles are off once switched off", async () => {
    await noPuzzles();
    await question();

    expect((await triviaPlanFor(await screenAt(), NOW))!.spot).toBe(false);
  });

  it("is null with neither, and for a screen with trivia off", async () => {
    await noPuzzles();
    const screen = await screenAt();
    expect(await triviaPlanFor(screen, NOW)).toBeNull();

    await question();
    expect(await triviaPlanFor({ ...screen, triviaEnabled: false }, NOW)).toBeNull();
  });

  it("goes on for a screen with only its weather off", async () => {
    const screen = await screenAt();

    const weatherOff = { ...screen, breaksEnabled: false };
    expect(await triviaPlanFor(weatherOff, NOW)).not.toBeNull();
  });

  it("carries the settings, the questions and the sponsors, with no weather", async () => {
    const asked = await question({ question: "Which?", answers: ["a", "b", "c", "d"], correct: 2 });
    const acme = await sponsor({ endsOn: day("2027-01-31") });

    const plan = await triviaPlanFor(await screenAt(), NOW);

    expect(plan).toMatchObject({
      everySeconds: 180,
      seconds: 15,
      timeZone: "America/New_York",
      sponsors: [{ id: acme.id, video: false, lastDay: "2027-01-31", logo: { mediaId: acme.logoId } }],
    });
    expect(plan!.questions).toEqual([
      { id: asked.id, question: "Which?", answers: ["a", "b", "c", "d"], correct: 2 },
    ]);
  });

  it("leaves out questions switched off and categories not ticked", async () => {
    await question({ question: "On?" });
    await question({ question: "Off?", enabled: false });
    await question({ question: "Politics?", category: 24 });

    const plan = await triviaPlanFor(await screenAt(), NOW);

    expect(plan!.questions.map((q) => q.question)).toEqual(["On?"]);
  });

  it("follows the ticked categories", async () => {
    await prisma.triviaSettings.create({ data: { id: "platform", categories: [24] } });
    await question({ question: "Knowledge?" });
    await question({ question: "Politics?", category: 24 });

    const plan = await triviaPlanFor(await screenAt(), NOW);

    expect(plan!.questions.map((q) => q.question)).toEqual(["Politics?"]);
  });

  it("sends 100 at most: the same ones all day, others the next", async () => {
    await prisma.triviaQuestion.createMany({
      data: Array.from({ length: 150 }, (_, i) => ({
        question: `Number ${i}?`,
        category: 9,
        answers: ["a", "b", "c", "d"],
        correct: 0,
      })),
    });
    const screen = await screenAt();
    const ids = async (now: Date) =>
      (await triviaPlanFor(screen, now))!.questions.map((q) => q.id);

    const first = await ids(NOW);

    expect(first).toHaveLength(100);
    expect(await ids(new Date("2026-12-29T04:00:00Z"))).toEqual(first);
    expect(await ids(new Date("2026-12-29T06:00:00Z"))).not.toEqual(first);
  });

  it("gives the sponsors of the screen's state and day", async () => {
    await question();
    await sponsor({ name: "Georgia", states: ["GA"] });
    await sponsor({ name: "Ends today", endsOn: day("2026-12-28") });
    await sponsor({ name: "Starts tomorrow", startsOn: day("2026-12-29") });

    const plan = await triviaPlanFor(await screenAt(), NOW);

    expect(plan!.sponsors.map((s) => s.name)).toEqual(["Ends today"]);
  });

  it("never throws, and says what failed", async () => {
    await question();
    await sponsor();
    const screen = await screenAt();
    vi.spyOn(storage, "createDownloadUrl").mockRejectedValue(new Error("storage down"));
    const log = vi.spyOn(logger, "error").mockImplementation(() => logger);

    expect(await triviaPlanFor(screen, NOW)).toBeNull();
    expect(log).toHaveBeenCalled();
  });
});
