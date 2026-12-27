import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

import type { AccessState } from "@/lib/access/state";
import { UnauthorizedError, NotFoundError } from "@/lib/errors";

const requireUserMock = vi.fn();
const resolveActiveOrgMock = vi.fn();
const listActiveOrgsMock = vi.fn();
const supportOrgIdMock = vi.fn();
vi.mock("@/lib/auth/context", () => ({
  requireUser: () => requireUserMock(),
  resolveActiveOrg: () => resolveActiveOrgMock(),
  listActiveOrgs: () => listActiveOrgsMock(),
  supportOrgId: () => supportOrgIdMock(),
}));

const getAccessStateMock = vi.fn<() => Promise<AccessState>>();
vi.mock("@/lib/access", () => ({ getAccessState: () => getAccessStateMock() }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

// Server actions; importing the real modules would pull in the database.
vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));
vi.mock("@/app/(app)/settings/actions", () => ({ switchOrg: vi.fn() }));

const suspended = { id: "org-1", name: "Closed Cafe" };
const other = { id: "org-2", name: "Open Diner" };

async function loadPage() {
  const mod = await import("@/app/blocked/page");
  return mod.default();
}

beforeEach(() => {
  vi.clearAllMocks();
  requireUserMock.mockResolvedValue({ id: "u1", email: "o@example.test", platformRole: null });
  supportOrgIdMock.mockResolvedValue(null);
  resolveActiveOrgMock.mockResolvedValue({ organizationId: suspended.id, role: "OWNER" });
  listActiveOrgsMock.mockResolvedValue([suspended, other]);
  getAccessStateMock.mockResolvedValue("suspended");
});

describe("/blocked", () => {
  it("tells a suspended owner, offering sign out and their other organization", async () => {
    render(await loadPage());
    expect(screen.getByText("This account is suspended.")).toBeTruthy();
    expect(screen.getByText("Contact LyneSign to continue. Your data is kept.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(screen.getByRole("button", { name: suspended.name })).toBeTruthy();
  });

  it("says when the trial has ended, with no switcher for a single organization", async () => {
    getAccessStateMock.mockResolvedValue("trialEnded");
    listActiveOrgsMock.mockResolvedValue([suspended]);
    render(await loadPage());
    expect(screen.getByText("Your free trial has ended.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: suspended.name })).toBeNull();
  });

  it("sends an active organization to /dashboard", async () => {
    getAccessStateMock.mockResolvedValue("active");
    await expect(loadPage()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("sends a support visit to /dashboard", async () => {
    supportOrgIdMock.mockResolvedValue(other.id);
    await expect(loadPage()).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("keeps a platform admin with no open account on their own blocked one", async () => {
    requireUserMock.mockResolvedValue({ id: "u1", email: "a@example.test", platformRole: "OWNER" });
    render(await loadPage());
    expect(screen.getByText("This account is suspended.")).toBeTruthy();
  });

  it("sends a signed out visitor to /login", async () => {
    requireUserMock.mockRejectedValue(new UnauthorizedError("Please sign in."));
    await expect(loadPage()).rejects.toThrow("REDIRECT:/login");
  });

  it("sends a user with no membership to /", async () => {
    resolveActiveOrgMock.mockRejectedValue(new NotFoundError("No org yet."));
    await expect(loadPage()).rejects.toThrow("REDIRECT:/");
  });
});
