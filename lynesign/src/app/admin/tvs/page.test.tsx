import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminTvsPage from "@/app/admin/tvs/page";
import type { TvRow } from "@/lib/platform/tvs";

let platformRole: PlatformRole | null = "OWNER";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "u1", email: "olive@x.test", platformRole } }),
}));
vi.mock("@/lib/db/root", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

const tvs: TvRow[] = [
  {
    id: "t1",
    make: "Samsung",
    model: "QM43C",
    sizeInches: 43,
    serial: "SN1",
    notes: "Wall mount",
    deviceId: "d1",
    device: { serial: "10000000aaaa", tag: "LS-001" },
  },
  {
    id: "t2",
    make: "LG",
    model: "UH5",
    sizeInches: null,
    serial: null,
    notes: null,
    deviceId: null,
    device: null,
  },
];
const list = vi.fn(async () => tvs);
const devices = vi.fn(async () => []);
vi.mock("@/lib/platform/tvs", () => ({ listTvs: () => list() }));
vi.mock("@/lib/platform/devices", () => ({ listDevices: () => devices() }));
vi.mock("@/app/admin/tvs/actions", () => ({ saveTvAction: vi.fn() }));

beforeEach(() => {
  platformRole = "OWNER";
  vi.clearAllMocks();
});

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the admin TVs page", () => {
  it("does not exist for a customer", async () => {
    platformRole = null;

    await expect(AdminTvsPage()).rejects.toThrow("NOT_FOUND");
    expect(list).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "MANAGER"] as const)("lets %s add and edit TVs", async (role) => {
    platformRole = role;

    render(await AdminTvsPage());

    const samsung = within(rowOf("Samsung"));
    for (const text of ["QM43C", "43 in", "SN1", "Wall mount"]) {
      expect(samsung.getByText(text)).toBeDefined();
    }
    expect(samsung.getByRole("link", { name: "LS-001" }).getAttribute("href")).toBe(
      "/admin/devices/d1",
    );
    expect(within(rowOf("LG")).queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Add TV" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Edit Samsung QM43C" })).toBeDefined();
  });

  it("shows Support the list with nothing to do", async () => {
    platformRole = "SUPPORT";

    render(await AdminTvsPage());

    expect(screen.getByText("Samsung")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Add TV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Samsung QM43C" })).toBeNull();
    expect(devices).not.toHaveBeenCalled();
  });

  it("says so when there are no TVs", async () => {
    list.mockResolvedValueOnce([]);

    render(await AdminTvsPage());

    expect(screen.getByText("No TVs yet")).toBeDefined();
  });
});
