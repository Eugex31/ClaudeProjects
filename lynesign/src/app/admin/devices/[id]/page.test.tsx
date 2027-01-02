import { render, screen, within } from "@testing-library/react";
import type { PlatformRole } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";

import AdminDevicePage from "@/app/admin/devices/[id]/page";
import type { DeviceDetail } from "@/lib/devices/types";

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
  useRouter: () => ({ refresh: vi.fn() }),
}));

const pi: DeviceDetail = {
  id: "d1",
  serial: "10000000aaaa",
  tag: "LS-001",
  notes: "Spare bracket in the box",
  state: "online",
  asleep: false,
  lastSeenAt: new Date(Date.now() - 60_000),
  enrolledAt: new Date("2026-12-01T12:00:00Z"),
  retiredAt: null,
  report: {
    serial: "10000000aaaa",
    model: "Raspberry Pi 4 Model B",
    osVersion: "Raspberry Pi OS 13",
    playerVersion: "1.2.0",
    uptimeSeconds: 2 * 86400 + 3 * 3600 + 5 * 60,
    temperatureC: 51.5,
    throttled: 0x50005,
    freeBytes: 5 * 1024 ** 3,
    memoryBytes: 3_980_000_000,
    network: { type: "wifi", ip: "192.168.1.20" },
    tv: { make: "SAM", model: "QM43 reported", width: 3840, height: 2160 },
    screenId: "s1",
    failedVersion: "1.3.0",
  },
  screen: { id: "s1", name: "Front", location: "Lobby", customer: "Acme", hours: null },
  tv: { make: "Samsung", model: "QM43C entered", sizeInches: 43, serial: "SN1" },
  pendingRelease: null,
  needsTimeZone: false,
  updateFailed: false,
  history: [
    {
      id: "a2",
      at: new Date("2026-12-03T12:00:00Z"),
      action: "device.command",
      by: "Ada",
      command: "reboot",
      version: null,
    },
    {
      id: "a1",
      at: new Date("2026-12-01T12:00:00Z"),
      action: "device.enrol",
      by: "System",
      command: null,
      version: null,
    },
  ],
};
const releases = vi.fn(async () => [
  { id: "r1", version: "1.4.0", sizeBytes: 1, createdAt: new Date() },
]);
vi.mock("@/lib/platform/releases", () => ({ listReleases: () => releases() }));
vi.mock("@/app/admin/releases/actions", () => ({ offerReleaseAction: vi.fn() }));
const detail = vi.fn<(id: string) => Promise<DeviceDetail | null>>(async () => pi);
const targets = vi.fn(async () => []);
vi.mock("@/lib/platform/devices", () => ({
  deviceDetail: (id: string) => detail(id),
  listTargets: () => targets(),
}));
vi.mock("@/app/admin/devices/actions", () => ({
  assignDeviceAction: vi.fn(),
  unassignDeviceAction: vi.fn(),
  sendCommandAction: vi.fn(),
  retireDeviceAction: vi.fn(),
  saveDeviceDetailsAction: vi.fn(),
}));

beforeEach(() => {
  platformRole = "OWNER";
  vi.clearAllMocks();
});

const page = async () => render(await AdminDevicePage({ params: Promise.resolve({ id: "d1" }) }));

const section = (heading: string) =>
  within(screen.getByRole("heading", { name: heading }).closest("section")!);

/** What the list in `scope` says next to `label`. */
const fact = (scope: ReturnType<typeof section>, label: string) =>
  scope.getByText(label, { selector: "dt" }).nextElementSibling!.textContent;

const actions = ["Assign", "Unassign", "Restart player", "Restart Pi", "Retire", "Save"];

describe("the page of one device", () => {
  it("does not exist for a customer", async () => {
    platformRole = null;

    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(detail).not.toHaveBeenCalled();
  });

  it("does not exist for a Pi that does not", async () => {
    detail.mockResolvedValueOnce(null);

    await expect(page()).rejects.toThrow("NOT_FOUND");
  });

  it("says Asleep in place of Online while its screen is", async () => {
    detail.mockResolvedValueOnce({ ...pi, asleep: true });
    await page();

    expect(screen.getByText("Asleep")).toBeDefined();
    expect(screen.queryByText("Online")).toBeNull();
  });

  it("shows the latest report", async () => {
    await page();

    const report = section("Latest report");
    expect(fact(report, "Serial number")).toBe("10000000aaaa");
    expect(fact(report, "Model")).toBe("Raspberry Pi 4 Model B");
    expect(fact(report, "OS version")).toBe("Raspberry Pi OS 13");
    expect(fact(report, "Player version")).toBe("1.2.0");
    expect(fact(report, "Running for")).toBe("2 d 3 h 5 min");
    expect(fact(report, "Temperature")).toBe("51.5 °C");
    expect(fact(report, "Low power")).toBe("Yes, now");
    expect(fact(report, "Overheating")).toBe("No");
    expect(fact(report, "RAM")).toBe("4 GB");
    expect(fact(report, "Free space")).toBe("5 GB");
    expect(fact(report, "Network")).toBe("Wi-Fi");
    expect(fact(report, "Local address")).toBe("192.168.1.20");
    expect(fact(report, "Rolled back release")).toBe("1.3.0");
  });

  it.each([
    [0, "No", "No"],
    [0x10000, "Since it started", "No"],
    [0x8, "No", "Yes, now"],
    [0x4, "No", "Yes, now"],
    [0x80000, "No", "Since it started"],
    [null, "Unknown", "Unknown"],
  ])("reads the flags %s", async (throttled, lowPower, overheating) => {
    detail.mockResolvedValueOnce({ ...pi, report: { ...pi.report!, throttled } });

    await page();

    expect(fact(section("Latest report"), "Low power")).toBe(lowPower);
    expect(fact(section("Latest report"), "Overheating")).toBe(overheating);
  });

  it("shows the TV the Pi reports beside the one entered", async () => {
    await page();

    const tv = section("TV");
    expect(tv.getByText("In the inventory")).toBeDefined();
    expect(tv.getByText("QM43C entered")).toBeDefined();
    expect(tv.getByText("43 in")).toBeDefined();
    expect(tv.getByText("SN1")).toBeDefined();
    expect(tv.getByText("Reported by the TV")).toBeDefined();
    expect(tv.getByText("QM43 reported")).toBeDefined();
    expect(tv.getByText("3840 x 2160")).toBeDefined();
  });

  it("shows the assignment, the notes and the history", async () => {
    await page();

    const assignment = section("Assignment");
    expect(fact(assignment, "Customer")).toBe("Acme");
    expect(fact(assignment, "Location")).toBe("Lobby");
    expect(fact(assignment, "Screen")).toBe("Front");
    expect(screen.getByLabelText<HTMLInputElement>("Tag").value).toBe("LS-001");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Notes").value).toBe(
      "Spare bracket in the box",
    );
    const rows = section("History")
      .getAllByRole("row")
      .slice(1)
      .map((tr) => within(tr).getAllByRole("cell").slice(1).map((td) => td.textContent));
    expect(rows).toEqual([
      ["Restart Pi asked for", "Ada"],
      ["Enrolled", "System"],
    ]);
  });

  it("says what has not happened yet", async () => {
    detail.mockResolvedValueOnce({
      ...pi,
      report: null,
      screen: null,
      tv: null,
      history: [],
      lastSeenAt: null,
      state: "offline",
    });

    await page();

    expect(screen.getByText("This Pi has not reported yet.")).toBeDefined();
    expect(screen.getByText("No screen. This Pi is in stock.")).toBeDefined();
    expect(screen.getByText("No TV is linked to this Pi.")).toBeDefined();
    expect(screen.getByText("The Pi has not reported a TV.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Unassign" })).toBeNull();
    expect(screen.getByRole("button", { name: "Assign" })).toBeDefined();
  });

  it.each([
    ["nothing", {}, []],
    ["a pending release", { pendingRelease: "1.4.0" }, ["Release 1.4.0 pending"]],
    ["a failed update", { updateFailed: true }, ["Update failed"]],
  ])("says %s about an update", async (_label, more, badges) => {
    detail.mockResolvedValueOnce({ ...pi, ...more });

    await page();

    expect(screen.queryAllByText(/pending$|^Update failed$/).map((b) => b.textContent)).toEqual(
      badges,
    );
  });

  it("says why a pending release is not being installed", async () => {
    const why = "Set the location's time zone, or use Install now";
    detail.mockResolvedValueOnce({ ...pi, pendingRelease: "1.4.0" });
    await page();
    expect(screen.queryByText(why)).toBeNull();

    detail.mockResolvedValueOnce({ ...pi, pendingRelease: "1.4.0", needsTimeZone: true });
    await page();
    expect(screen.getByText(why)).toBeDefined();
  });

  it("names a release in the history", async () => {
    detail.mockResolvedValueOnce({
      ...pi,
      history: [{ ...pi.history[0], action: "device.release", command: null, version: "1.4.0" }],
    });

    await page();

    expect(section("History").getByText("Release 1.4.0 sent")).toBeDefined();
  });

  it("lets only an Owner install a release", async () => {
    await page();
    expect(screen.getByRole("button", { name: "Install release" })).toBeDefined();
  });

  it("offers a Manager no release", async () => {
    platformRole = "MANAGER";

    await page();

    expect(screen.queryByRole("button", { name: "Install release" })).toBeNull();
    expect(releases).not.toHaveBeenCalled();
  });

  it.each([
    ["rolled back", "1.3.0"],
    ["already runs", "1.2.0"],
  ])("does not offer the release the Pi %s", async (_label, version) => {
    releases.mockResolvedValueOnce([{ id: "r1", version, sizeBytes: 1, createdAt: new Date() }]);

    await page();

    expect(screen.queryByRole("button", { name: "Install release" })).toBeNull();
  });

  it.each(["OWNER", "MANAGER"] as const)("gives %s the actions", async (role) => {
    platformRole = role;

    await page();

    for (const name of actions) expect(screen.getByRole("button", { name })).toBeDefined();
    expect(targets).toHaveBeenCalled();
  });

  it("gives Support none", async () => {
    platformRole = "SUPPORT";

    await page();

    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Spare bracket in the box")).toBeDefined();
    expect(targets).not.toHaveBeenCalled();
  });

  it("leaves a retired Pi only its tag and notes to change", async () => {
    detail.mockResolvedValueOnce({
      ...pi,
      state: "retired",
      retiredAt: new Date("2026-12-04T12:00:00Z"),
      screen: null,
    });

    await page();

    expect(screen.getByText(/Retired on 4 Dec 2026/)).toBeDefined();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Save"]);
  });
});
