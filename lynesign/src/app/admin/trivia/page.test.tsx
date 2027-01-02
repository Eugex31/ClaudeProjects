import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AdminTriviaPage from "./page";

let signedIn = true;
let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "admin-1", email: "admin@x.test", platformRole } } : null,
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/admin/trivia",
}));

const overview = vi.fn(async () => ({
  categories: [9, 22],
  collectedAt: new Date("2027-01-01T12:00:00Z") as Date | null,
  onHand: 1234,
  spotDifference: true,
}));
const row = (over = {}) => ({
  id: "q1",
  question: "Which planet is closest to the Sun?",
  category: 9,
  answers: ["Venus", "Mercury", "Mars", "Earth"],
  correct: 1,
  enabled: true,
  ...over,
});
const list = vi.fn(async (_q: string, page: number) => ({
  rows: [row(), row({ id: "q2", question: "Which is off?", category: 22, enabled: false })],
  total: 120,
  page,
  pages: 3,
}));
vi.mock("@/lib/platform/trivia", () => ({
  triviaOverview: () => overview(),
  listTrivia: (q: string, page: number) => list(q, page),
}));
const switchQuestion = vi.fn(async (): Promise<{ error?: string }> => ({}));
const saveCategories = vi.fn(async (): Promise<{ error?: string }> => ({}));
const switchSpot = vi.fn(async (): Promise<{ error?: string }> => ({}));
vi.mock("./actions", () => ({
  setSpotDifferenceAction: (...args: unknown[]) => switchSpot(...(args as [])),
  setTriviaQuestionEnabledAction: (...args: unknown[]) => switchQuestion(...(args as [])),
  saveTriviaCategoriesAction: (...args: unknown[]) => saveCategories(...(args as [])),
}));

// The checkbox measures itself inside a form, which jsdom cannot.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

beforeEach(() => {
  platformRole = "OWNER";
  signedIn = true;
  vi.clearAllMocks();
});

const page = (search: Record<string, string> = {}) =>
  AdminTriviaPage({ searchParams: Promise.resolve(search) });
const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the admin trivia page", () => {
  it.each(["SUPPORT", null] as const)("does not exist for %s", async (role) => {
    platformRole = role;

    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(overview).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("shows the categories, what is on hand and the questions", async () => {
    render(await page());

    expect(screen.getByRole("checkbox", { name: "General Knowledge" }).dataset.state).toBe("checked");
    expect(screen.getByRole("checkbox", { name: "Politics" }).dataset.state).toBe("unchecked");
    expect(screen.getByText(/1,234 questions on hand/)).toBeDefined();
    expect(screen.getByText(/Last collected 1 Jan 2027/)).toBeDefined();

    const planet = rowOf("Which planet is closest to the Sun?");
    expect(within(planet).getByText("Mercury")).toBeDefined();
    expect(within(planet).getByText("General Knowledge")).toBeDefined();
    expect(
      within(planet).getByRole("button", { name: "Switch off: Which planet is closest to the Sun?" }),
    ).toBeDefined();
    expect(
      within(rowOf("Which is off?")).getByRole("button", { name: "Switch on: Which is off?" }),
    ).toBeDefined();
  });

  it("says so before anything was collected", async () => {
    overview.mockResolvedValueOnce({
      categories: [9],
      collectedAt: null,
      onHand: 0,
      spotDifference: true,
    });
    list.mockResolvedValueOnce({ rows: [], total: 0, page: 1, pages: 1 });

    render(await page());

    expect(screen.getByText(/Not collected yet/)).toBeDefined();
    expect(screen.getByText(/No questions/)).toBeDefined();
  });

  it("speaks of one question as one", async () => {
    overview.mockResolvedValueOnce({
      categories: [9],
      collectedAt: null,
      onHand: 1,
      spotDifference: true,
    });

    render(await page());

    expect(screen.getByText(/^1 question on hand\./)).toBeDefined();
  });

  it("switches the puzzles off, and on again", async () => {
    const { unmount } = render(await page());
    expect(screen.getByText("Puzzles are on.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Switch puzzles off" }));
    await waitFor(() => expect(switchSpot).toHaveBeenCalledWith(false));
    unmount();

    overview.mockResolvedValueOnce({
      categories: [9],
      collectedAt: null,
      onHand: 1,
      spotDifference: false,
    });
    render(await page());
    expect(screen.getByText("Puzzles are off.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Switch puzzles on" }));
    await waitFor(() => expect(switchSpot).toHaveBeenLastCalledWith(true));
  });

  it("searches, and keeps the search from page to page", async () => {
    render(await page({ q: "planet", page: "2" }));

    expect(list).toHaveBeenCalledWith("planet", 2);
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("planet");
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe(
      "/admin/trivia?q=planet&page=1",
    );
    expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe(
      "/admin/trivia?q=planet&page=3",
    );
    expect(screen.getByText("Page 2 of 3")).toBeDefined();
  });

  it("switches a question off", async () => {
    render(await page());

    fireEvent.click(
      screen.getByRole("button", { name: "Switch off: Which planet is closest to the Sun?" }),
    );

    await waitFor(() => expect(switchQuestion).toHaveBeenCalledWith("q1", false));
  });

  it("saves the ticked categories", async () => {
    render(await page());

    fireEvent.click(screen.getByRole("checkbox", { name: "Politics" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Geography" }));
    fireEvent.click(screen.getByRole("button", { name: "Save categories" }));

    await waitFor(() => expect(saveCategories).toHaveBeenCalledWith([9, 24]));
  });

  it("says why a change was refused", async () => {
    switchQuestion.mockResolvedValueOnce({ error: "That question no longer exists." });
    render(await page());

    fireEvent.click(screen.getByRole("button", { name: "Switch on: Which is off?" }));

    expect((await screen.findByRole("alert")).textContent).toBe("That question no longer exists.");
  });
});
