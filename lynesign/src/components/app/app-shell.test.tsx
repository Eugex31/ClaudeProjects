import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AuthLayout from "@/app/(auth)/layout";
import { AppShell } from "@/components/app/app-shell";

vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));
vi.mock("@/components/app/nav-sidebar", () => ({ NavSidebar: () => null }));
vi.mock("@/components/app/org-switcher", () => ({ OrgSwitcher: () => null }));

describe("the header", () => {
  it("reads Platform admin without an active organization", () => {
    const view = render(
      <AppShell nav={[]} orgs={[]} user={{ email: "a@b.test" }}>
        page
      </AppShell>,
    );

    expect(view.getByText("Platform admin")).toBeDefined();
  });

  it("does not with one", () => {
    const view = render(
      <AppShell nav={[]} orgs={[]} activeOrgId="o1" user={{ email: "a@b.test" }}>
        page
      </AppShell>,
    );

    expect(view.queryByText("Platform admin")).toBeNull();
  });
});

describe("the LyneSign logo", () => {
  it("heads the sidebar", () => {
    const view = render(
      <AppShell nav={[]} orgs={[]} activeOrgId="o1" user={{ email: "a@b.test" }}>
        page
      </AppShell>,
    );

    expect(view.getByAltText("LyneSign").getAttribute("src")).toBe("/logo.png");
    expect(view.container.textContent).not.toContain("LyneSign");
  });

  it("heads the sign-in pages", () => {
    const view = render(<AuthLayout>form</AuthLayout>);

    expect(view.getByRole("heading", { name: "Welcome to LyneSign" })).toBeDefined();
    expect(view.getByAltText("Welcome to LyneSign").getAttribute("src")).toBe("/logo.png");
  });
});
