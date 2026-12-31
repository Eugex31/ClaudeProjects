"use server";

import { revalidatePath } from "next/cache";

import type { DeviceCommand, ScreenTarget } from "@/lib/devices/types";
import {
  assignDevice,
  cancelLicenseCode,
  createLicenseCode,
  retireDevice,
  saveDeviceDetails,
  saveDeviceHours,
  sendCommand,
  unassignDevice,
} from "@/lib/platform/devices";

/**
 * Changes to the Pis and their license codes. Each library function calls
 * `requirePlatform` and validates its own arguments.
 */
async function refreshed<T>(change: Promise<T>): Promise<T> {
  const result = await change;
  // The list and the page of each Pi.
  revalidatePath("/admin/devices", "layout");
  return result;
}

export async function createLicenseCodeAction(target: ScreenTarget | null) {
  return refreshed(createLicenseCode(target));
}

export async function cancelLicenseCodeAction(id: string) {
  return refreshed(cancelLicenseCode(id));
}

export async function assignDeviceAction(id: string, target: ScreenTarget, confirmed: boolean) {
  return refreshed(assignDevice(id, target, confirmed));
}

export async function unassignDeviceAction(id: string) {
  return refreshed(unassignDevice(id));
}

export async function sendCommandAction(id: string, command: DeviceCommand) {
  return refreshed(sendCommand(id, command));
}

export async function retireDeviceAction(id: string) {
  return refreshed(retireDevice(id));
}

export async function saveDeviceHoursAction(id: string, screenId: string, field: string) {
  return refreshed(saveDeviceHours(id, screenId, field));
}

export async function saveDeviceDetailsAction(id: string, details: { tag: string; notes: string }) {
  return refreshed(saveDeviceDetails(id, details));
}
