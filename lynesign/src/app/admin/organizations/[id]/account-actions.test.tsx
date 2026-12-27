import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

import { AccountActions } from "@/app/admin/organizations/[id]/account-actions";
import {
  changePlanAction,
  extendTrialAction,
  reactivateAction,
  suspendAction,
} from "@/app/admin/actions";

vi.mock("@/app/admin/actions", () => ({
  changePlanAction: vi.fn(async () => ({})),
  extendTrialAction: vi.fn(async () => ({})),
  suspendAction: vi.fn(async () => ({})),
  reactivateAction: vi.fn(async () => ({})),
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

const OWNER_CAN = { changePlan: true, changeFree: true, suspend: true };
const MANAGER_CAN = { changePlan: true, changeFree: false, suspend: true };
const SUPPORT_CAN = { changePlan: false, changeFree: false, suspend: false };

function view(overrides: Partial<React.ComponentProps<typeof AccountActions>> = {}) {
  return render(
    <AccountActions
      organizationId="o1"
      name="Acme"
      access="active"
      onTrial={false}
      screensPaired={3}
      planKey={null}
      freeReason={null}
      can={OWNER_CAN}
      latestTrialDate={null}
      {...overrides}
    />,
  );
}

/** Clicks a button and lets the action it starts settle. */
async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

function choosePlan(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Plan" }), { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("option", { name }), { key: "Enter" });
}

const freeBox = () => screen.getByRole("checkbox", { name: "Free (100% discount)" });
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("AccountActions", () => {
  it("offers a trial end date to an organization on trial", () => {
    view({ onTrial: true });

    expect(screen.getByLabelText("Trial ends on (UTC)")).toBeDefined();
  });

  it("offers no trial end date to a paid organization", () => {
    view();

    expect(screen.queryByLabelText("Trial ends on (UTC)")).toBeNull();
  });

  it("extends the trial to the chosen date", async () => {
    view({ onTrial: true });

    fireEvent.change(screen.getByLabelText("Trial ends on (UTC)"), {
      target: { value: "2027-03-01" },
    });
    await click("Extend trial");

    expect(extendTrialAction).toHaveBeenCalledWith("o1", "2027-03-01");
  });

  it("saves the chosen plan as a paying one", async () => {
    view();

    choosePlan("Growth");
    await click("Save");

    expect(changePlanAction).toHaveBeenCalledWith("o1", "GROWTH", null);
  });

  it("shows a free account's plan and reason, and switches free off", async () => {
    view({ planKey: "GROWTH", freeReason: "Non-profit" });

    expect(screen.getByRole("combobox", { name: "Plan" }).textContent).toContain("Growth");
    expect(freeBox().getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe("Non-profit");

    fireEvent.click(freeBox());
    expect(screen.queryByLabelText("Reason")).toBeNull();
    await click("Save");

    expect(changePlanAction).toHaveBeenCalledWith("o1", "GROWTH", null);
  });

  it("makes an account free with the reason typed", async () => {
    view({ planKey: "STARTER" });

    expect(freeBox().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText("Reason")).toBeNull();
    fireEvent.click(freeBox());
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Food bank" } });
    await click("Save");

    expect(changePlanAction).toHaveBeenCalledWith("o1", "STARTER", "Food bank");
  });

  it("saves nothing without a plan", () => {
    view();

    expect(saveButton().disabled).toBe(true);
    fireEvent.click(freeBox());
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Food bank" } });

    expect(saveButton().disabled).toBe(true);
  });

  it("saves no free account without a reason", () => {
    view({ planKey: "GROWTH" });
    fireEvent.click(freeBox());

    expect(saveButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "   " } });
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Food bank" } });
    expect(saveButton().disabled).toBe(false);
  });

  it("asks before suspending, saying what stops", async () => {
    view();

    await click("Suspend");
    expect(suspendAction).not.toHaveBeenCalled();
    expect(screen.getByText("3 screens will stop showing content.")).toBeDefined();

    await click("Suspend account");
    expect(suspendAction).toHaveBeenCalledWith("o1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts a single screen in the singular", async () => {
    view({ screensPaired: 1 });

    await click("Suspend");

    expect(screen.getByText("1 screen will stop showing content.")).toBeDefined();
  });

  it.each([
    [3, "The trial has ended, so 3 screens already get no content."],
    [1, "The trial has ended, so 1 screen already gets no content."],
  ])("says that an ended trial has already stopped %d", async (screensPaired, wording) => {
    view({ access: "trialEnded", onTrial: true, screensPaired });

    await click("Suspend");

    expect(screen.getByText(wording)).toBeDefined();
  });

  it("offers one way to close the confirmation by name, and one to cancel it", async () => {
    view();
    await click("Suspend");

    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
    await click("Cancel");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(suspendAction).not.toHaveBeenCalled();
  });

  it("offers a suspended organization reactivation instead", async () => {
    view({ access: "suspended" });

    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
    await click("Reactivate");

    expect(reactivateAction).toHaveBeenCalledWith("o1");
  });

  it("shows why an action was refused", async () => {
    vi.mocked(extendTrialAction).mockResolvedValueOnce({ error: "Choose today or a later date." });
    view({ onTrial: true });

    fireEvent.change(screen.getByLabelText("Trial ends on (UTC)"), {
      target: { value: "2020-01-01" },
    });
    await click("Extend trial");

    expect(screen.getByRole("alert").textContent).toBe("Choose today or a later date.");
  });
});

describe("AccountActions for each admin role", () => {
  const planSelect = () => screen.queryByRole("combobox", { name: "Plan" });
  const button = (name: string) => screen.queryByRole("button", { name });

  it.each(["active", "suspended"] as const)(
    "shows Support no plan, save, suspend or reactivate on an %s account",
    (access) => {
      view({ can: SUPPORT_CAN, access, onTrial: true, planKey: "GROWTH" });

      expect(planSelect()).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
      for (const name of ["Save", "Suspend", "Reactivate"]) expect(button(name), name).toBeNull();
      expect(button("Extend trial")).not.toBeNull();
    },
  );

  it("shows a Manager no free box, and saves a paying plan", async () => {
    view({ can: MANAGER_CAN });

    expect(screen.queryByRole("checkbox")).toBeNull();
    choosePlan("Growth");
    await click("Save");

    expect(changePlanAction).toHaveBeenCalledWith("o1", "GROWTH", null);
    expect(button("Suspend")).not.toBeNull();
  });

  it("shows a Manager no plan or save on a free account", () => {
    view({ can: MANAGER_CAN, planKey: "GROWTH", freeReason: "Non-profit" });

    expect(planSelect()).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByLabelText("Reason")).toBeNull();
    expect(button("Save")).toBeNull();
    expect(button("Suspend")).not.toBeNull();
  });

  it("limits the trial date to the latest one the role may choose", () => {
    view({ onTrial: true, latestTrialDate: "2027-01-26" });

    expect(screen.getByLabelText("Trial ends on (UTC)").getAttribute("max")).toBe("2027-01-26");
  });

  it("puts no limit on the trial date without one", () => {
    view({ onTrial: true });

    expect(screen.getByLabelText("Trial ends on (UTC)").hasAttribute("max")).toBe(false);
  });
});
