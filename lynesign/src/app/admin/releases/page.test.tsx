import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminReleasesPage from "@/app/admin/releases/page";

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

const list = vi.fn(async () => [
  {
    id: "r1",
    version: "20261230.1200",
    sizeBytes: 2 * 1024 * 1024,
    createdAt: new Date("2026-12-30T12:00:00Z"),
  },
]);
const devices = vi.fn(async () => []);
vi.mock("@/lib/platform/releases", () => ({ listReleases: () => list() }));
vi.mock("@/lib/platform/devices", () => ({ listDevices: () => devices() }));
vi.mock("@/app/admin/releases/actions", () => ({
  startReleaseUploadAction: vi.fn(),
  publishReleaseAction: vi.fn(),
  offerReleaseAction: vi.fn(),
}));

beforeEach(() => {
  platformRole = "OWNER";
  vi.clearAllMocks();
});

const row = () => within(screen.getByText("20261230.1200").closest("tr")!);

describe("the admin releases page", () => {
  it("does not exist for a customer", async () => {
    platformRole = null;

    await expect(AdminReleasesPage()).rejects.toThrow("NOT_FOUND");
    expect(list).not.toHaveBeenCalled();
  });

  it("lets an Owner upload and send", async () => {
    render(await AdminReleasesPage());

    expect(row().getByText("2 MB")).toBeDefined();
    expect(row().getByText("30 Dec 2026")).toBeDefined();
    expect(row().getByRole("button", { name: "Send 20261230.1200" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Upload release" })).toBeDefined();
  });

  it.each(["MANAGER", "SUPPORT"] as const)("only shows %s the releases", async (role) => {
    platformRole = role;

    render(await AdminReleasesPage());

    expect(row().getByText("2 MB")).toBeDefined();
    expect(screen.queryAllByRole("button", { name: /Send|Upload/ })).toEqual([]);
    expect(devices).not.toHaveBeenCalled();
  });
});
