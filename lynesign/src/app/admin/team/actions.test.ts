import { describe, it, expect, vi, beforeEach } from "vitest";

import { changeTeamRoleAction } from "@/app/admin/team/actions";

const change = vi.fn(async (): Promise<{ error?: string }> => ({}));
vi.mock("@/lib/platform/team", () => ({
  changeTeamRole: () => change(),
  cancelInvitation: vi.fn(),
  inviteTeamMember: vi.fn(),
  removeTeamMember: vi.fn(),
}));
vi.mock("@/lib/auth/context", () => ({ requirePlatform: async () => ({ id: "me" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("changeTeamRoleAction", () => {
  // The team page is not found for anyone but an Owner.
  it("sends an Owner who demoted themselves to /admin", async () => {
    await expect(changeTeamRoleAction("me", "SUPPORT")).rejects.toThrow("REDIRECT:/admin");
  });

  it("stays after changing someone else", async () => {
    await expect(changeTeamRoleAction("them", "SUPPORT")).resolves.toEqual({});
  });

  it("stays when the change was refused", async () => {
    change.mockResolvedValueOnce({ error: "The platform needs at least one Owner." });

    await expect(changeTeamRoleAction("me", "SUPPORT")).resolves.toEqual({
      error: "The platform needs at least one Owner.",
    });
  });
});
