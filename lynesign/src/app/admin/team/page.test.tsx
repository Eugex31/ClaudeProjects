import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminLayout from "@/app/admin/layout";
import AdminTeamPage from "@/app/admin/team/page";

let platformRole: PlatformRole = "OWNER";
let pathname = "/admin/team";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "u1", email: "olive@x.test", platformRole } }),
}));
vi.mock("@/lib/db/root", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  usePathname: () => pathname,
}));
const listMock = vi.fn(async () => ({
  members: [
    { userId: "u1", name: "Olive", email: "olive@x.test", role: "OWNER", joinedAt: new Date("2026-12-01T12:00:00Z") },
    { userId: "u2", name: null, email: "sam@x.test", role: "SUPPORT", joinedAt: new Date("2026-12-20T12:00:00Z") },
  ],
  invitations: [
    { id: "i1", email: "mia@x.test", role: "MANAGER", url: "http://x.test/team-invite/abc", expired: false },
  ],
  removed: [{ userId: "u9", name: "Rex", email: "rex@x.test" }],
}));
vi.mock("@/lib/platform/team", () => ({ listTeam: () => listMock() }));
vi.mock("@/app/admin/team/actions", () => ({
  inviteTeamMemberAction: vi.fn(),
  cancelInvitationAction: vi.fn(),
  changeTeamRoleAction: vi.fn(),
  removeTeamMemberAction: vi.fn(),
  invitedCustomersAction: vi.fn(),
}));
vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  platformRole = "OWNER";
  pathname = "/admin/team";
  listMock.mockClear();
});

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the admin team page", () => {
  it.each(["MANAGER", "SUPPORT"] as const)("does not exist for %s", async (role) => {
    platformRole = role;

    await expect(AdminTeamPage()).rejects.toThrow("NOT_FOUND");
    expect(listMock).not.toHaveBeenCalled();
  });

  it("shows the Owner the team, the open invitations and Invite", async () => {
    render(await AdminTeamPage());

    expect(screen.getByRole("button", { name: "Invite" })).toBeDefined();
    const olive = rowOf("olive@x.test");
    expect(within(olive).getByText("Olive")).toBeDefined();
    expect(within(olive).getByRole("combobox").textContent).toContain("Owner");
    expect(within(olive).getByText("1 Dec 2026")).toBeDefined();
    // With no name, the address stands in for it.
    expect(screen.getAllByText("sam@x.test")).toHaveLength(2);

    const mia = rowOf("mia@x.test");
    expect(within(mia).getByText("Manager")).toBeDefined();
    expect(within(mia).getByRole("button", { name: "Copy link for mia@x.test" })).toBeDefined();
    expect(within(mia).getByRole("button", { name: "Cancel invitation for mia@x.test" })).toBeDefined();
  });
});

describe("the admin navigation", () => {
  const links = async () => {
    render(await AdminLayout({ children: null }));
    return screen.getAllByRole("link").map((link) => ({
      name: link.textContent,
      current: link.getAttribute("aria-current") === "page",
    }));
  };

  it("shows the Owner Team, marked current there instead of Organizations", async () => {
    expect(await links()).toEqual([
      { name: "Dashboard", current: false },
      { name: "Organizations", current: false },
      { name: "Team", current: true },
      { name: "Breaks", current: false },
      { name: "Trivia", current: false },
      { name: "Network campaigns", current: false },
      { name: "Locations", current: false },
      { name: "Devices", current: false },
      { name: "TVs", current: false },
      { name: "Releases", current: false },
    ]);
  });

  it("keeps Organizations current on an organization's page", async () => {
    pathname = "/admin/organizations/o1";

    expect(await links()).toEqual([
      { name: "Dashboard", current: false },
      { name: "Organizations", current: true },
      { name: "Team", current: false },
      { name: "Breaks", current: false },
      { name: "Trivia", current: false },
      { name: "Network campaigns", current: false },
      { name: "Locations", current: false },
      { name: "Devices", current: false },
      { name: "TVs", current: false },
      { name: "Releases", current: false },
    ]);
  });

  it.each([
    [
      "MANAGER",
      [
        "Dashboard",
        "Organizations",
        "Breaks",
        "Trivia",
        "Network campaigns",
        "Locations",
        "Devices",
        "TVs",
        "Releases",
      ],
    ],
    ["SUPPORT", ["Dashboard", "Organizations", "Locations", "Devices", "TVs", "Releases"]],
  ] as const)("shows %s no Team", async (role, names) => {
    platformRole = role;
    pathname = "/admin";

    expect((await links()).map((link) => link.name)).toEqual(names);
  });
});
