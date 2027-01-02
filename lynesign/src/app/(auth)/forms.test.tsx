/**
 * Until the page script loads, a form is submitted by the browser itself, and
 * without `method="post"` that is a GET with every field in the address. These
 * tests render each form as the server does, before any script has run.
 */

import type { ComponentType } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

import { requestPasswordReset } from "@/app/(auth)/actions";
import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import AcceptInvitePage from "@/app/(auth)/invite/[token]/page";
import LoginPage from "@/app/(auth)/login/page";
import RegisterPage from "@/app/(auth)/register/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import AcceptTeamInvitePage from "@/app/(auth)/team-invite/[token]/page";

vi.mock("@/app/(auth)/actions", () => ({
  acceptInvite: vi.fn(),
  acceptTeamInvite: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ token: "invite-token" }),
  useSearchParams: () => new URLSearchParams(),
}));

const forms: [string, ComponentType, string[]][] = [
  ["sign in", LoginPage, ["email", "password"]],
  ["register", RegisterPage, ["name", "email", "password", "organizationName"]],
  ["forgot password", ForgotPasswordPage, ["email"]],
  ["reset password", ResetPasswordPage, ["password"]],
  ["accept invite", AcceptInvitePage, ["name", "password"]],
  ["accept team invite", AcceptTeamInvitePage, ["name", "password"]],
];

describe("auth forms submitted before the page script loads", () => {
  it.each(forms)("%s keeps its fields out of the address", (_title, Page, fields) => {
    const root = document.createElement("div");
    root.innerHTML = renderToString(<Page />);

    const form = root.querySelector("form")!;
    expect(Array.from(form.querySelectorAll("input"), (input) => input.name)).toEqual(fields);
    expect(form.method).toBe("post");
  });
});

describe("forgot password", () => {
  it("says so, instead of claiming an email went, when there were too many tries", async () => {
    const refused = "Too many tries. Wait 60 minutes and try again.";
    vi.mocked(requestPasswordReset).mockResolvedValueOnce({ error: refused });
    const view = render(<ForgotPasswordPage />);
    fireEvent.change(view.getByLabelText("Email"), { target: { value: "a@b.com" } });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Send reset link" }));
    });

    expect(view.getByRole("alert").textContent).toBe(refused);
    expect(view.queryByRole("status")).toBeNull();
    cleanup();
  });
});
