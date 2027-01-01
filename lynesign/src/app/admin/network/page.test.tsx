import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AdminLayout from "@/app/admin/layout";
import AdminNetworkPage from "@/app/admin/network/page";

let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "u1", email: "olive@x.test", platformRole } }),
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
  usePathname: () => "/admin/network",
}));

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const campaign = {
  id: "n1",
  name: "Vote",
  advertiser: "Friends of Pat",
  kind: "IMAGE" as const,
  mediaKey: "platform/network/a.png",
  startsOn: day("2026-10-01"),
  endsOn: day("2026-11-03"),
  allCustomers: true,
  organizationIds: [] as string[],
  states: [] as string[],
  enabled: true,
  everyMinutes: 15,
  shown: 7,
};
const list = vi.fn(async () => [
  campaign,
  {
    ...campaign,
    id: "n2",
    name: "Fair",
    kind: "VIDEO" as const,
    allCustomers: false,
    organizationIds: ["o2", "gone"],
    states: ["TX"],
    enabled: false,
    shown: 0,
  },
]);
vi.mock("@/lib/platform/network", () => ({
  listCampaigns: () => list(),
  listDeletedCampaignsShown: async () => [{ id: "n3", name: "Rally", advertiser: "County" }],
  listCustomers: async () => [
    { id: "o1", name: "Acme" },
    { id: "o2", name: "Bolt" },
  ],
}));
vi.mock("@/lib/storage", () => ({
  storage: { createDownloadUrl: async (key: string) => `http://files.test/${key}` },
}));
vi.mock("@/app/admin/network/actions", () => ({
  startAdUploadAction: vi.fn(),
  saveCampaignAction: vi.fn(),
  setCampaignEnabledAction: vi.fn(),
  deleteCampaignAction: vi.fn(),
}));
vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  platformRole = "OWNER";
  vi.clearAllMocks();
});

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the network campaigns page", () => {
  it.each(["SUPPORT", null] as const)("does not exist for %s", async (role) => {
    platformRole = role;

    await expect(AdminNetworkPage()).rejects.toThrow("NOT_FOUND");
    expect(list).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "MANAGER"] as const)("shows %s the campaigns", async (role) => {
    platformRole = role;

    render(await AdminNetworkPage());

    const vote = rowOf("Vote");
    expect(within(vote).getByRole<HTMLImageElement>("img", { name: "Vote preview" }).src).toBe(
      "http://files.test/platform/network/a.png",
    );
    expect(within(vote).getByText("1 Oct 2026 to 3 Nov 2026")).toBeDefined();
    expect(within(vote).getByText("Every 15 min")).toBeDefined();
    expect(within(vote).getByText("All customers")).toBeDefined();
    expect(within(vote).getByText("Everywhere")).toBeDefined();
    expect(within(vote).getByText("7")).toBeDefined();

    const fair = rowOf("Fair");
    // A customer removed since is not named.
    expect(within(fair).getByText("Bolt")).toBeDefined();
    expect(within(fair).getByText("TX")).toBeDefined();
    expect(within(fair).getByText("Off")).toBeDefined();

    expect(screen.getByRole("button", { name: "Add campaign" })).toBeDefined();
    const form = screen.getByRole("button", { name: "Export plays" }).closest("form")!;
    expect(form.getAttribute("action")).toBe("/api/admin/export/network");
    const which = within(form).getByLabelText<HTMLSelectElement>("Campaign");
    expect(which.name).toBe("campaign");
    expect([...which.options].map((option) => [option.value, option.text])).toEqual([
      ["", "All campaigns"],
      ["n1", "Vote (Friends of Pat)"],
      ["n2", "Fair (Friends of Pat)"],
      ["n3", "Rally (County), deleted"],
    ]);
  });
});

describe("the Network campaigns link in the admin navigation", () => {
  const links = async () => {
    render(await AdminLayout({ children: null }));
    return screen.getAllByRole("link").map((link) => link.textContent);
  };

  it.each(["OWNER", "MANAGER"] as const)("is there for %s, marked current", async (role) => {
    platformRole = role;

    expect(await links()).toContain("Network campaigns");
    expect(
      screen.getByRole("link", { name: "Network campaigns" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("is not there for Support", async () => {
    platformRole = "SUPPORT";

    expect(await links()).not.toContain("Network campaigns");
  });
});
