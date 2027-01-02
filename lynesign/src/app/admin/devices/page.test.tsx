import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminDevicesPage from "@/app/admin/devices/page";
import AdminLayout from "@/app/admin/layout";
import type { DeviceRow } from "@/lib/devices/types";

let platformRole: PlatformRole | null = "OWNER";
let signedIn = true;
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () =>
    signedIn ? { user: { id: "u1", email: "olive@x.test", platformRole } } : null,
}));
vi.mock("@/lib/db/root", () => ({ prisma: {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  usePathname: () => "/admin/devices",
  useRouter: () => ({ push: vi.fn() }),
}));

const row = (more: Partial<DeviceRow>): DeviceRow => ({
  id: "d1",
  serial: "10000000aaaa",
  tag: null,
  organizationId: null,
  customer: null,
  location: null,
  screen: null,
  playerVersion: null,
  memoryBytes: null,
  lastSeenAt: null,
  state: "offline",
  asleep: false,
  ...more,
});
const fleet: DeviceRow[] = [
  row({
    tag: "LS-001",
    organizationId: "o1",
    customer: "Acme",
    location: "Lobby",
    screen: "Front",
    playerVersion: "1.2.0",
    memoryBytes: 3_980_000_000,
    lastSeenAt: new Date(Date.now() - 60_000),
    state: "online",
  }),
  row({ id: "d2", serial: "10000000bbbb", state: "online", lastSeenAt: new Date() }),
  row({ id: "d3", serial: "10000000cccc" }),
  row({ id: "d4", serial: "10000000dddd", state: "retired" }),
  row({ id: "d5", serial: "10000000eeee", state: "retired" }),
];
const list = vi.fn(async (filter?: object) =>
  filter && Object.values(filter).some(Boolean) ? [fleet[0]] : fleet,
);
const targets = vi.fn(async () => []);
const codes = vi.fn(async () => [
  {
    id: "c1",
    hint: "JKLM",
    createdAt: new Date("2026-12-30T12:00:00Z"),
    customer: "Globex",
    location: "Yard",
    screen: "Gate",
  },
]);
vi.mock("@/lib/platform/devices", () => ({
  listDevices: (filter?: object) => list(filter),
  listTargets: () => targets(),
  listLicenseCodes: () => codes(),
}));
vi.mock("@/app/admin/devices/actions", () => ({
  createLicenseCodeAction: vi.fn(),
  cancelLicenseCodeAction: vi.fn(),
}));
vi.mock("@/app/(auth)/actions", () => ({ signOutAction: vi.fn() }));

beforeEach(() => {
  platformRole = "OWNER";
  signedIn = true;
  vi.clearAllMocks();
});

const page = async (search: Record<string, string | string[]> = {}) =>
  render(await AdminDevicesPage({ searchParams: Promise.resolve(search) }));

/** The number on the total with this label. */
const total = (label: string) =>
  screen.getByText(label, { selector: "p" }).nextElementSibling!.textContent;

const rowOf = (text: string) => screen.getByText(text).closest("tr")!;

describe("the admin devices page", () => {
  it("does not exist for a customer", async () => {
    platformRole = null;

    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(list).not.toHaveBeenCalled();
    expect(targets).not.toHaveBeenCalled();
  });

  it("asks someone signed out to sign in", async () => {
    signedIn = false;

    await expect(page()).rejects.toThrow("REDIRECT:/login");
    expect(list).not.toHaveBeenCalled();
  });

  it("shows the totals", async () => {
    await page();

    expect(total("All")).toBe("5");
    expect(total("Online")).toBe("2");
    expect(total("Offline")).toBe("1");
    expect(total("In stock")).toBe("2");
    expect(total("Retired")).toBe("2");
  });

  it("lists each Pi under its columns, linked to its page", async () => {
    await page();

    const pis = within(rowOf("LS-001").closest("table")!);
    expect(pis.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Serial",
      "Tag",
      "Customer",
      "Location",
      "Screen",
      "Player version",
      "RAM",
      "Last seen",
      "Status",
    ]);
    const first = rowOf("LS-001");
    expect(within(first).getByRole("link", { name: "10000000aaaa" }).getAttribute("href")).toBe(
      "/admin/devices/d1",
    );
    for (const text of ["Acme", "Lobby", "Front", "1.2.0", "4 GB", "1 minute ago", "Online"]) {
      expect(within(first).getByText(text)).toBeDefined();
    }
    expect(within(rowOf("10000000cccc")).getByText("Never")).toBeDefined();
    expect(within(rowOf("10000000cccc")).getByText("Unknown")).toBeDefined();
    expect(within(rowOf("10000000cccc")).getByText("Offline")).toBeDefined();
    expect(within(rowOf("10000000dddd")).getByText("Retired")).toBeDefined();
  });

  it("shows a Pi whose screen is asleep as Asleep", async () => {
    const asleep = [row({ state: "online", asleep: true })];
    list.mockResolvedValueOnce(asleep).mockResolvedValueOnce(asleep);
    await page();

    const only = rowOf("10000000aaaa");
    expect(within(only).getByText("Asleep")).toBeDefined();
    expect(within(only).queryByText("Online")).toBeNull();
  });

  it("filters the list by the address, keeping the totals of the whole fleet", async () => {
    await page({ customer: "o1", status: "online", version: "1.2.0" });

    expect(list).toHaveBeenCalledWith({
      organizationId: "o1",
      status: "online",
      version: "1.2.0",
    });
    expect(screen.queryByText("10000000bbbb")).toBeNull();
    expect(total("All")).toBe("5");
  });

  it("takes only one value for each filter", async () => {
    await page({ customer: ["o1", "o2"], status: "nonsense" });

    expect(list).toHaveBeenCalledWith({
      organizationId: undefined,
      status: undefined,
      version: undefined,
    });
  });

  it("says so when there are no Pis", async () => {
    list.mockResolvedValue([]);

    await page();

    expect(screen.getByText("No Pis here")).toBeDefined();
    list.mockReset();
  });

  it.each(["OWNER", "MANAGER"] as const)("lets %s make a license code", async (role) => {
    platformRole = role;
    list.mockResolvedValue(fleet);

    await page();

    expect(screen.getByRole("button", { name: "New license code" })).toBeDefined();
    expect(targets).toHaveBeenCalled();
    expect(within(rowOf("JKLM")).getByText("Gate")).toBeDefined();
    expect(within(rowOf("JKLM")).getByText("30 Dec 2026")).toBeDefined();
    expect(screen.getByRole("button", { name: "Cancel code ending JKLM" })).toBeDefined();
  });

  it("shows Support the list with nothing to do", async () => {
    platformRole = "SUPPORT";
    list.mockResolvedValue(fleet);

    await page();

    expect(screen.getByRole("link", { name: "10000000aaaa" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "New license code" })).toBeNull();
    expect(screen.queryByText("JKLM")).toBeNull();
    expect(targets).not.toHaveBeenCalled();
    expect(codes).not.toHaveBeenCalled();
  });
});

describe("the Devices and TVs links in the admin navigation", () => {
  it.each(["OWNER", "MANAGER", "SUPPORT"] as const)("are there for %s", async (role) => {
    platformRole = role;

    render(await AdminLayout({ children: null }));

    expect(screen.getByRole("link", { name: "Releases" }).getAttribute("href")).toBe(
      "/admin/releases",
    );

    expect(screen.getByRole("link", { name: "Devices" }).getAttribute("href")).toBe(
      "/admin/devices",
    );
    expect(screen.getByRole("link", { name: "Devices" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "TVs" }).getAttribute("href")).toBe("/admin/tvs");
  });
});
