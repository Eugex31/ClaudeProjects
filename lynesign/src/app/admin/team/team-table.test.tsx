import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

import { InviteTeamDialog, TeamTable, type TeamTableProps } from "@/app/admin/team/team-table";
import {
  cancelInvitationAction,
  changeTeamRoleAction,
  inviteTeamMemberAction,
  invitedCustomersAction,
  removeTeamMemberAction,
} from "@/app/admin/team/actions";

vi.mock("@/app/admin/team/actions", () => ({
  inviteTeamMemberAction: vi.fn(async () => ({})),
  cancelInvitationAction: vi.fn(async () => ({})),
  changeTeamRoleAction: vi.fn(async () => ({})),
  removeTeamMemberAction: vi.fn(async () => ({})),
  invitedCustomersAction: vi.fn(async () => ({ invited: [] })),
}));

beforeAll(() => {
  // What the Radix select needs to open under jsdom.
  const proto = window.Element.prototype as unknown as Record<string, unknown>;
  proto.scrollIntoView = vi.fn();
  proto.hasPointerCapture = vi.fn(() => false);
  proto.releasePointerCapture = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
});

const URL = "http://x.test/team-invite/abc";
const INVITATIONS_GO = /every open invitation is cancelled/i;

const members: TeamTableProps["members"] = [
  { userId: "u1", name: "Olive", email: "olive@x.test", role: "OWNER", joined: "1 Dec 2026" },
  { userId: "u2", name: "Otto", email: "otto@x.test", role: "OWNER", joined: "2 Dec 2026" },
  { userId: "u3", name: "Sam", email: "sam@x.test", role: "SUPPORT", joined: "3 Dec 2026" },
];

function view(
  invitations: TeamTableProps["invitations"] = [],
  removed: TeamTableProps["removed"] = [],
) {
  return render(
    <TeamTable selfId="u1" members={members} invitations={invitations} removed={removed} />,
  );
}

const invitation = { id: "i1", email: "mia@x.test", role: "MANAGER" as const, url: URL, expired: false };

/** Clicks a button and lets the action it starts settle. */
async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function choose(combobox: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), { key: "Enter" });
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("option", { name: option }), { key: "Enter" });
  });
}

const dialog = () => screen.getByRole("dialog");

describe("changing a role", () => {
  it("applies at once to someone who is not an Owner", async () => {
    view();

    await choose("Role for Sam", "Manager");

    expect(changeTeamRoleAction).toHaveBeenCalledWith("u3", "MANAGER");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before demoting an Owner, saying the invitations go", async () => {
    view();

    await choose("Role for Otto", "Support");
    expect(changeTeamRoleAction).not.toHaveBeenCalled();
    expect(dialog().textContent).toMatch(INVITATIONS_GO);
    expect(dialog().textContent).not.toContain("Team page");

    await click("Change role");
    expect(changeTeamRoleAction).toHaveBeenCalledWith("u2", "SUPPORT");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("tells an Owner demoting themselves that they lose the page", async () => {
    view();

    await choose("Role for Olive", "Manager");

    expect(dialog().textContent).toContain("You will lose the Team page.");
  });

  it("changes nothing when the confirmation is cancelled", async () => {
    view();

    await choose("Role for Otto", "Support");
    await click("Cancel");

    expect(changeTeamRoleAction).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Role for Otto" }).textContent).toContain("Owner");
  });

  it("shows why it was refused", async () => {
    vi.mocked(changeTeamRoleAction).mockResolvedValueOnce({ error: "That person is not on the team." });
    view();

    await choose("Role for Sam", "Manager");

    expect(screen.getByRole("alert").textContent).toBe("That person is not on the team.");
  });
});

describe("removing a member", () => {
  it("asks first, and says nothing of invitations for someone who is not an Owner", async () => {
    view();

    await click("Remove Sam");
    expect(removeTeamMemberAction).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain("signed out at once");
    expect(dialog().textContent).not.toMatch(INVITATIONS_GO);

    await click("Remove member");
    expect(removeTeamMemberAction).toHaveBeenCalledWith("u3");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says the invitations go when removing an Owner", async () => {
    view();

    await click("Remove Otto");

    expect(dialog().textContent).toMatch(INVITATIONS_GO);
  });

  it("is not offered on yourself", () => {
    view();

    expect((screen.getByRole("button", { name: "Remove Olive" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows why it was refused", async () => {
    vi.mocked(removeTeamMemberAction).mockResolvedValueOnce({ error: "The platform needs at least one Owner." });
    view();

    await click("Remove Otto");
    await click("Remove member");

    expect(screen.getByRole("alert").textContent).toBe("The platform needs at least one Owner.");
  });
});

describe("after removing someone who invited people into customer accounts", () => {
  it("lists each address with the access it has now", async () => {
    vi.mocked(removeTeamMemberAction).mockResolvedValueOnce({
      invited: [
        { email: "me@private.test", organizationId: "o1", organization: "Costa Signage", role: "ADMIN", pending: false, via: null },
        { email: "two@private.test", organizationId: "o1", organization: "Costa Signage", role: null, pending: true, via: "me@private.test" },
        { email: "temp@private.test", organizationId: "o2", organization: "Other Org", role: null, pending: false, via: null },
      ],
    });
    view();

    await click("Remove Sam");
    expect(dialog().textContent).toContain("Customer invitations they sent that are still open are cancelled.");
    await click("Remove member");

    const rows = within(dialog()).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toEqual([
      "me@private.test, Costa Signage: has access as Admin",
      "two@private.test, Costa Signage: invitation still open (invited by me@private.test)",
      "temp@private.test, Other Org: no access",
    ]);
    expect(
      within(dialog()).getAllByRole("link", { name: "Costa Signage" })[0].getAttribute("href"),
    ).toBe("/admin/organizations/o1");

    await click("Done");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("can be opened again from the removed list", async () => {
    view([], [{ userId: "u9", name: "Rex", email: "rex@x.test" }]);

    await click("Customer invitations sent by Rex");

    expect(invitedCustomersAction).toHaveBeenCalledWith("u9");
    expect(dialog().textContent).toContain("They invited no one into a customer account.");
  });
});

describe("open invitations", () => {
  const writeText = vi.fn(async () => {});

  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("copies the link", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    view([invitation]);

    await click("Copy link for mia@x.test");

    expect(writeText).toHaveBeenCalledWith(URL);
    expect(screen.queryByText(URL)).toBeNull();
  });

  // Over plain http on a network address the browser offers no clipboard.
  it("shows the link to copy by hand when the browser cannot copy it", async () => {
    view([invitation]);

    await click("Copy link for mia@x.test");

    expect(screen.getByText(URL)).toBeDefined();
  });

  it("cancels one", async () => {
    view([invitation]);

    await click("Cancel invitation for mia@x.test");

    expect(cancelInvitationAction).toHaveBeenCalledWith("i1");
  });

  it("offers no link to an expired one, which can still be cancelled", () => {
    view([{ ...invitation, expired: true }]);

    expect(screen.getByText("Expired")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Copy link for mia@x.test" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel invitation for mia@x.test" })).toBeDefined();
  });

  it("says when there are none", () => {
    view();

    expect(screen.getByText("No invitations are waiting to be accepted.")).toBeDefined();
  });
});

describe("inviting", () => {
  async function send(email: string, role?: string) {
    render(<InviteTeamDialog />);
    await click("Invite");
    fireEvent.change(within(dialog()).getByLabelText("Email"), { target: { value: email } });
    if (role) await choose("Role", role);
    await click("Send invitation");
  }

  it("sends the email and role, starting from Support, and closes", async () => {
    await send("new@x.test");

    expect(inviteTeamMemberAction).toHaveBeenCalledWith("new@x.test", "SUPPORT");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the chosen role", async () => {
    await send("new@x.test", "Manager");

    expect(inviteTeamMemberAction).toHaveBeenCalledWith("new@x.test", "MANAGER");
  });

  it("stays open with the reason when refused", async () => {
    vi.mocked(inviteTeamMemberAction).mockResolvedValueOnce({ error: "That person is already on the team." });

    await send("sam@x.test");

    expect(within(dialog()).getByRole("alert").textContent).toBe("That person is already on the team.");
  });
});
