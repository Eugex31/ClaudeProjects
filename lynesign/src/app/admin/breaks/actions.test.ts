import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  saveBreakSettingsAction,
  saveSponsorAction,
  setSponsorEnabledAction,
} from "@/app/admin/breaks/actions";

const save = vi.fn<(form: FormData) => Promise<{ error?: string }>>(async () => ({}));
const enable = vi.fn<(id: string, enabled: boolean) => Promise<object>>(async () => ({}));
const settings = vi.fn<(every: number, seconds: number) => Promise<object>>(async () => ({}));
vi.mock("@/lib/platform/sponsors", () => ({
  saveSponsor: (form: FormData) => save(form),
  setSponsorEnabled: (id: string, enabled: boolean) => enable(id, enabled),
  saveBreakSettings: (every: number, seconds: number) => settings(every, seconds),
}));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidate(path) }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the breaks actions", () => {
  it("passes the form on and refreshes the page", async () => {
    const form = new FormData();

    await expect(saveSponsorAction(form)).resolves.toEqual({});

    expect(save).toHaveBeenCalledWith(form);
    expect(revalidate).toHaveBeenCalledWith("/admin/breaks");
  });

  it("switches a sponsor and refreshes the page", async () => {
    await setSponsorEnabledAction("s1", false);

    expect(enable).toHaveBeenCalledWith("s1", false);
    expect(revalidate).toHaveBeenCalledWith("/admin/breaks");
  });

  it("saves the settings and refreshes the page", async () => {
    await saveBreakSettingsAction(5, 20);

    expect(settings).toHaveBeenCalledWith(5, 20);
    expect(revalidate).toHaveBeenCalledWith("/admin/breaks");
  });

  it("answers with the refusal", async () => {
    save.mockResolvedValueOnce({ error: "Choose a logo." });

    await expect(saveSponsorAction(new FormData())).resolves.toEqual({ error: "Choose a logo." });
  });
});
