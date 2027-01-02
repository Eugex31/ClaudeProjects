import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminBreaksPage from "@/app/admin/breaks/page";
import AdminLayout from "@/app/admin/layout";

let platformRole: PlatformRole | null = "OWNER";
let signedIn = true;
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "u1", email: "olive@x.test", platformRole } } : null,
}));
vi.mock("@/lib/db/root", () => ({ prisma: {} }));
vi.mock("@/lib/platform/exports", () => ({ latestDayAnywhere: async () => "2026-12-31" }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  usePathname: () => "/admin/breaks",
}));

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const list = vi.fn(async () => [
  {
    id: "s1",
    name: "Acme Coffee",
    logoKey: "platform/sponsors/a.png",
    startsOn: day("2026-12-01"),
    endsOn: day("2026-12-31"),
    states: [] as string[],
    enabled: true,
  },
  {
    id: "s2",
    name: "Sunshine Bank",
    logoKey: "platform/sponsors/b.mp4",
    startsOn: day("2027-01-01"),
    endsOn: day("2027-03-01"),
    states: ["FL", "GA"],
    enabled: false,
  },
]);
const settings = vi.fn(async () => ({ everyMinutes: 4, seconds: 25, weather: true }));
const counts = vi.fn(async () => [
  { sponsorId: "s1", day: "2026-12-28", count: 7 },
  { sponsorId: "s1", day: "2026-12-27", count: 5 },
]);
vi.mock("@/lib/platform/sponsors", () => ({
  listSponsors: () => list(),
  breakSettings: () => settings(),
  sponsorCounts: () => counts(),
}));
vi.mock("@/lib/storage", () => ({
  storage: { createDownloadUrl: async (key: string) => `http://files.test/${key}` },
}));
vi.mock("@/app/admin/breaks/actions", () => ({
  saveSponsorAction: vi.fn(),
  setSponsorEnabledAction: vi.fn(),
  saveBreakSettingsAction: vi.fn(),
  setWeatherBreaksAction: vi.fn(),
}));
vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  platformRole = "OWNER";
  signedIn = true;
  vi.clearAllMocks();
});

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the admin breaks page", () => {
  it.each(["SUPPORT", null] as const)("does not exist for %s", async (role) => {
    platformRole = role;

    await expect(AdminBreaksPage()).rejects.toThrow("NOT_FOUND");
    expect(list).not.toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
    expect(counts).not.toHaveBeenCalled();
  });

  it("asks someone signed out to sign in", async () => {
    signedIn = false;

    await expect(AdminBreaksPage()).rejects.toThrow("REDIRECT:/login");
    expect(list).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "MANAGER"] as const)("shows %s the settings and the sponsors", async (role) => {
    platformRole = role;

    render(await AdminBreaksPage());

    expect(screen.getByLabelText<HTMLInputElement>("Minutes between breaks").value).toBe("4");
    expect(screen.getByLabelText<HTMLInputElement>("Seconds each break lasts").value).toBe("25");
    expect(screen.getByRole("button", { name: "Add sponsor" })).toBeDefined();
    expect(screen.getByText("The weather forecast is running.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Stop weather" })).toBeDefined();

    const acme = rowOf("Acme Coffee");
    expect(
      within(acme).getByRole<HTMLImageElement>("img", { name: "Acme Coffee banner" }).src,
    ).toBe("http://files.test/platform/sponsors/a.png");
    expect(within(acme).getByText("1 Dec 2026 to 31 Dec 2026")).toBeDefined();
    expect(within(acme).getByText("Everywhere")).toBeDefined();
    expect(within(acme).getByText("On")).toBeDefined();
    expect(within(acme).getByRole("button", { name: "Switch off Acme Coffee" })).toBeDefined();
    expect(within(acme).getByRole("button", { name: "Edit Acme Coffee" })).toBeDefined();
    expect(within(acme).getByText("12")).toBeDefined();
    expect(within(acme).getByText("28 Dec 2026: 7")).toBeDefined();
    expect(within(acme).getByText("27 Dec 2026: 5")).toBeDefined();

    const bank = rowOf("Sunshine Bank");
    const video = within(bank).getByLabelText<HTMLVideoElement>("Sunshine Bank banner");
    expect(video.tagName).toBe("VIDEO");
    expect(video.src).toBe("http://files.test/platform/sponsors/b.mp4");
    expect(video.muted).toBe(true);
    expect(within(bank).getByText("1 Jan 2027 to 1 Mar 2027")).toBeDefined();
    expect(within(bank).getByText("FL, GA")).toBeDefined();
    expect(within(bank).getByText("Off")).toBeDefined();
    expect(within(bank).getByRole("button", { name: "Switch on Sunshine Bank" })).toBeDefined();
  });

  it("says so when there are no sponsors", async () => {
    list.mockResolvedValueOnce([]);

    render(await AdminBreaksPage());

    expect(screen.getByText(/No sponsors yet/)).toBeDefined();
  });
});

describe("the Breaks link in the admin navigation", () => {
  const links = async () => {
    render(await AdminLayout({ children: null }));
    return screen.getAllByRole("link").map((link) => link.textContent);
  };

  it.each(["OWNER", "MANAGER"] as const)("is there for %s, marked current", async (role) => {
    platformRole = role;

    expect(await links()).toContain("Breaks");
    expect(screen.getByRole("link", { name: "Breaks" }).getAttribute("aria-current")).toBe("page");
  });

  it("is not there for Support", async () => {
    platformRole = "SUPPORT";

    expect(await links()).toEqual(["Dashboard", "Organizations", "Locations", "Devices", "TVs", "Releases"]);
  });
});
