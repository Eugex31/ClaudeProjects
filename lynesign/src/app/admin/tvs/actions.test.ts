import { describe, it, expect, vi, beforeEach } from "vitest";

import { saveTvAction } from "@/app/admin/tvs/actions";

const save = vi.fn<(form: FormData) => Promise<{ error?: string }>>(async () => ({}));
vi.mock("@/lib/platform/tvs", () => ({ saveTv: (form: FormData) => save(form) }));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => revalidate(path, type),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the TV action", () => {
  it("passes the form on and refreshes the TVs and the device pages", async () => {
    const form = new FormData();

    await expect(saveTvAction(form)).resolves.toEqual({});

    expect(save).toHaveBeenCalledWith(form);
    expect(revalidate).toHaveBeenCalledWith("/admin/tvs", undefined);
    expect(revalidate).toHaveBeenCalledWith("/admin/devices", "layout");
  });

  it("answers with the refusal", async () => {
    save.mockResolvedValueOnce({ error: "Enter the TV's make." });

    await expect(saveTvAction(new FormData())).resolves.toEqual({
      error: "Enter the TV's make.",
    });
  });
});
