import { act, fireEvent, render } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { visitedOrganizationAction } from "@/app/admin/actions";
import { createPlaylist } from "@/app/(app)/playlists/actions";
import { NewPlaylistDialog } from "@/components/app/playlists/new-playlist-dialog";
import { NotFoundError } from "@/lib/errors";
import type { PlatformRole } from "@prisma/client";

const requireOrgMock = vi.fn();
const listActiveOrgsMock = vi.fn();
vi.mock("@/lib/auth/context", () => ({
  requireOrg: () => requireOrgMock(),
  listActiveOrgs: () => listActiveOrgsMock(),
}));

const redirectMock = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
vi.mock("next/navigation", () => ({
  redirect: (to: string) => redirectMock(to),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/app/(app)/playlists/actions", () => ({ createPlaylist: vi.fn(async () => ({ id: "p1" })) }));

const findOrgMock = vi.fn();
vi.mock("@/lib/db/root", () => ({
  prisma: { organization: { findUniqueOrThrow: (args: unknown) => findOrgMock(args) } },
}));

vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));
vi.mock("@/app/admin/actions", () => ({
  leaveOrganizationAction: vi.fn(),
  visitedOrganizationAction: vi.fn(),
}));
vi.mock("@/components/app/nav-sidebar", () => ({ NavSidebar: () => null }));
vi.mock("@/components/app/org-switcher", () => ({
  OrgSwitcher: ({ orgs, activeOrgId }: { orgs: { id: string; name: string }[]; activeOrgId: string }) => (
    <ul data-active={activeOrgId}>
      {orgs.map((org) => (
        <li key={org.id}>{org.name}</li>
      ))}
    </ul>
  ),
}));

async function renderLayout(children: React.ReactNode = null) {
  const mod = await import("@/app/(app)/layout");
  return mod.default({ children } as never);
}

/** Draws the layout for a platform admin or not, inside a visit or not, and returns to the tab. */
async function comeBackToTheTab(platformRole: PlatformRole | null, supportVisit: boolean) {
  const drawn = context(supportVisit);
  drawn.user.platformRole = platformRole;
  requireOrgMock.mockResolvedValueOnce(drawn);
  listActiveOrgsMock.mockResolvedValueOnce([{ id: "o1", name: "Acme" }]);
  findOrgMock.mockResolvedValueOnce({ id: "o1", name: "Acme" });
  // The answer matches what was drawn, so nothing reloads.
  vi.mocked(visitedOrganizationAction).mockResolvedValue(supportVisit ? "o1" : null);
  render(await renderLayout());
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
}

/** What `requireOrg` hands the layout for an organization `o1`. */
function context(supportVisit: boolean) {
  return {
    user: {
      id: "u1",
      email: "a@b.test",
      platformRole: (supportVisit ? "OWNER" : null) as PlatformRole | null,
    },
    organizationId: "o1",
    actor: { kind: "user", userId: "u1", role: "OWNER" },
    supportVisit,
  };
}

describe("(app) layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects to /register?onboard=1 when the user has no membership", async () => {
    requireOrgMock.mockRejectedValueOnce(new NotFoundError("No org yet."));
    await expect(renderLayout()).rejects.toThrow("REDIRECT:/register?onboard=1");
  });

  it("rethrows an unexpected error rather than redirecting", async () => {
    requireOrgMock.mockRejectedValueOnce(new Error("boom"));
    await expect(renderLayout()).rejects.toThrow("boom");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("shows no banner outside a support visit", async () => {
    requireOrgMock.mockResolvedValueOnce(context(false));
    listActiveOrgsMock.mockResolvedValueOnce([{ id: "o1", name: "Acme" }]);

    const view = render(await renderLayout());

    expect(view.container.textContent).not.toContain("as LyneSign");
    expect(findOrgMock).not.toHaveBeenCalled();
  });

  it.each([
    ["OWNER", "Owner"],
    ["MANAGER", "Manager"],
    ["SUPPORT", "Support"],
  ] as const)("names the role %s in the banner of a visit", async (platformRole, label) => {
    const visit = context(true);
    visit.user.platformRole = platformRole;
    requireOrgMock.mockResolvedValueOnce(visit);
    listActiveOrgsMock.mockResolvedValueOnce([{ id: "o1", name: "Acme" }]);
    findOrgMock.mockResolvedValueOnce({ id: "o1", name: "Acme" });

    const view = render(await renderLayout());

    expect(view.getByText(`You are in Acme as LyneSign ${label}.`)).toBeDefined();
  });

  it("names the visited organization in a banner and in the switcher", async () => {
    requireOrgMock.mockResolvedValueOnce(context(true));
    listActiveOrgsMock.mockResolvedValueOnce([{ id: "o2", name: "My own" }]);
    findOrgMock.mockResolvedValueOnce({ id: "o1", name: "Acme" });

    const view = render(await renderLayout());

    expect(view.getByText("You are in Acme as LyneSign Owner.")).toBeDefined();
    expect(view.getByRole("button", { name: "Leave" })).toBeDefined();
    expect(view.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Acme", "My own"]);
    expect(findOrgMock).toHaveBeenCalledWith({
      where: { id: "o1" },
      select: { id: true, name: true },
    });
  });

  it("tells the forms on the page which organization it was drawn for", async () => {
    requireOrgMock.mockResolvedValueOnce(context(false));
    listActiveOrgsMock.mockResolvedValueOnce([{ id: "o1", name: "Acme" }]);
    const view = render(await renderLayout(<NewPlaylistDialog />));

    await act(async () => view.getByRole("button", { name: "New playlist" }).click());
    fireEvent.change(view.getByLabelText("Name"), { target: { value: "Lobby" } });
    await act(async () => view.getByRole("button", { name: "Create playlist" }).click());

    expect(createPlaylist).toHaveBeenCalledWith("o1", { name: "Lobby", description: undefined });
  });

  it("drops an open form when the tab changes organization, and keeps it otherwise", async () => {
    /** What a background refresh draws once the tab's cookie names `organizationId`. */
    async function drawnFor(organizationId: string) {
      requireOrgMock.mockResolvedValueOnce({ ...context(false), organizationId });
      listActiveOrgsMock.mockResolvedValueOnce([{ id: organizationId, name: "Acme" }]);
      return renderLayout(<NewPlaylistDialog />);
    }

    const view = render(await drawnFor("o1"));
    await act(async () => view.getByRole("button", { name: "New playlist" }).click());
    fireEvent.change(view.getByLabelText("Name"), { target: { value: "Lobby" } });

    view.rerender(await drawnFor("o1"));
    expect((view.getByLabelText("Name") as HTMLInputElement).value).toBe("Lobby");

    view.rerender(await drawnFor("o2"));
    expect(view.queryByRole("dialog")).toBeNull();
  });

  it("watches for a visit starting on a platform admin's page with no banner", async () => {
    await comeBackToTheTab("SUPPORT", false);
    expect(visitedOrganizationAction).toHaveBeenCalledOnce();
  });

  it("asks once during a visit, through the banner", async () => {
    await comeBackToTheTab("OWNER", true);
    expect(visitedOrganizationAction).toHaveBeenCalledOnce();
  });

  it("watches nothing for anyone else", async () => {
    await comeBackToTheTab(null, false);
    expect(visitedOrganizationAction).not.toHaveBeenCalled();
  });

  it("lists the visited organization once when the admin is also a member", async () => {
    requireOrgMock.mockResolvedValueOnce(context(true));
    listActiveOrgsMock.mockResolvedValueOnce([{ id: "o1", name: "Acme" }]);
    findOrgMock.mockResolvedValueOnce({ id: "o1", name: "Acme" });

    const view = render(await renderLayout());

    expect(view.getAllByRole("listitem")).toHaveLength(1);
  });
});
