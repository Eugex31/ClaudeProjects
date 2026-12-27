/**
 * The visit is one cookie for the whole browser, so a tab left on one customer
 * would save into whichever was opened last. The banner reloads such a tab, and
 * a platform admin's tab with no banner is reloaded once a visit starts.
 */

import { act, render } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { SupportBanner, SupportVisitWatch } from "@/components/app/support-banner";

const visitedMock = vi.fn<() => Promise<string | null>>();
vi.mock("@/app/admin/actions", () => ({
  leaveOrganizationAction: vi.fn(),
  visitedOrganizationAction: () => visitedMock(),
}));

const reload = vi.fn();
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.clearAllMocks();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.stubGlobal("location", { reload });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const draw = () =>
  render(<SupportBanner organizationId="o1" organizationName="Acme" roleLabel="Manager" />);

async function fire(target: EventTarget, type: string) {
  await act(async () => {
    target.dispatchEvent(new Event(type));
  });
}
const focus = () => fire(window, "focus");
const visibilityChange = () => fire(document, "visibilitychange");

describe.each([
  ["the window regains focus", focus],
  ["the tab becomes visible", visibilityChange],
])("when %s", (_label, comeBack) => {
  it("leaves the page alone while the same account is open", async () => {
    visitedMock.mockResolvedValue("o1");
    draw();

    await comeBack();

    expect(visitedMock).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads when another account is open", async () => {
    visitedMock.mockResolvedValue("o2");
    draw();

    await comeBack();

    expect(reload).toHaveBeenCalled();
  });

  it("reloads when no account is open any more", async () => {
    visitedMock.mockResolvedValue(null);
    draw();

    await comeBack();

    expect(reload).toHaveBeenCalled();
  });
});

describe.each([
  ["the window regains focus", focus],
  ["the tab becomes visible", visibilityChange],
])("a platform admin's page with no visit, when %s", (_label, comeBack) => {
  it("is left alone while there is still none", async () => {
    visitedMock.mockResolvedValue(null);
    render(<SupportVisitWatch />);

    await comeBack();

    expect(visitedMock).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once an account has been opened", async () => {
    visitedMock.mockResolvedValue("o2");
    render(<SupportVisitWatch />);

    await comeBack();

    expect(reload).toHaveBeenCalled();
  });
});

it("names the role in use", () => {
  expect(draw().getByText("You are in Acme as LyneSign Manager.")).toBeDefined();
});

describe("the support visit check", () => {
  it("reloads when the server refuses to answer", async () => {
    visitedMock.mockRejectedValue(
      Object.assign(new Error("refused"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" }),
    );
    draw();

    await focus();

    expect(reload).toHaveBeenCalled();
  });

  it("leaves the page alone when the server cannot be reached", async () => {
    visitedMock.mockRejectedValue(new TypeError("Failed to fetch"));
    draw();

    await focus();

    expect(reload).not.toHaveBeenCalled();
  });

  it("does not ask while the tab is hidden", async () => {
    visibility = "hidden";
    draw();

    await visibilityChange();

    expect(visitedMock).not.toHaveBeenCalled();
  });

  it("stops asking once the banner is gone", async () => {
    draw().unmount();

    await focus();
    await visibilityChange();

    expect(visitedMock).not.toHaveBeenCalled();
  });
});
