import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  assignDeviceAction,
  cancelLicenseCodeAction,
  createLicenseCodeAction,
  retireDeviceAction,
  saveDeviceDetailsAction,
  saveDeviceHoursAction,
  sendCommandAction,
  unassignDeviceAction,
} from "@/app/admin/devices/actions";

const done = vi.fn<(...args: unknown[]) => Promise<{ error?: string }>>(async () => ({}));
vi.mock("@/lib/platform/devices", () => ({
  createLicenseCode: (...args: unknown[]) => done("createLicenseCode", ...args),
  cancelLicenseCode: (...args: unknown[]) => done("cancelLicenseCode", ...args),
  assignDevice: (...args: unknown[]) => done("assignDevice", ...args),
  unassignDevice: (...args: unknown[]) => done("unassignDevice", ...args),
  sendCommand: (...args: unknown[]) => done("sendCommand", ...args),
  retireDevice: (...args: unknown[]) => done("retireDevice", ...args),
  saveDeviceDetails: (...args: unknown[]) => done("saveDeviceDetails", ...args),
  saveDeviceHours: (...args: unknown[]) => done("saveDeviceHours", ...args),
}));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => revalidate(path, type),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the device actions", () => {
  it.each([
    ["createLicenseCode", [null], () => createLicenseCodeAction(null)],
    ["cancelLicenseCode", ["c1"], () => cancelLicenseCodeAction("c1")],
    [
      "assignDevice",
      ["d1", { screenId: "s1" }, true],
      () => assignDeviceAction("d1", { screenId: "s1" }, true),
    ],
    ["unassignDevice", ["d1"], () => unassignDeviceAction("d1")],
    ["sendCommand", ["d1", "reboot"], () => sendCommandAction("d1", "reboot")],
    ["retireDevice", ["d1"], () => retireDeviceAction("d1")],
    ["saveDeviceHours", ["d1", "s1", ""], () => saveDeviceHoursAction("d1", "s1", "")],
    [
      "saveDeviceDetails",
      ["d1", { tag: "A", notes: "" }],
      () => saveDeviceDetailsAction("d1", { tag: "A", notes: "" }),
    ],
  ])("%s passes its arguments on and refreshes the pages", async (name, args, call) => {
    await expect(call()).resolves.toEqual({});

    expect(done).toHaveBeenCalledWith(name, ...args);
    expect(revalidate).toHaveBeenCalledWith("/admin/devices", "layout");
  });

  it("answers with the refusal", async () => {
    done.mockResolvedValueOnce({ error: "Set the location's time zone first." });

    await expect(assignDeviceAction("d1", { screenId: "s1" }, false)).resolves.toEqual({
      error: "Set the location's time zone first.",
    });
  });
});
