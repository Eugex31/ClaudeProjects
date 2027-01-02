/**
 * The Raspberry Pis LyneSign owns, the team's inventory of them and the license
 * codes that enrol them.
 * `enrolDevice` and `deviceFromKey` are for a Pi, which has no session: the code
 * or the key it sends is what lets it in. Every other export calls
 * `requirePlatform` before it touches the database. Their arguments arrive
 * through server actions, so none is trusted to have its declared type.
 */

import { Prisma, type Device } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { installsNow, ONLINE_WITHIN_MS, realTimeZone } from "@/lib/devices/timing";
import type {
  DeviceCommand,
  DeviceDetail,
  DeviceReport,
  DeviceRow,
  DeviceState,
  EnrolInput,
  EnrolReply,
  LicenseCodeRow,
  ScreenTarget,
  TargetCustomer,
} from "@/lib/devices/types";
import { PlanLimitError } from "@/lib/errors";
import { generateLicenseCode, hashDeviceToken, newDeviceToken, normalizeCode } from "@/lib/pairing";
import { assertCanAddScreen } from "@/lib/plan-limits";
import { holdLocation, holdScreen } from "@/lib/removal";
import { DEVICE_COMMANDS, deviceDetailsSchema } from "@/lib/validation/devices";
import { screenSchema } from "@/lib/validation/screens";
import { BAD_HOURS, hoursColumn, NO_CLOCK } from "@/lib/hours/column";
import { parseWeek } from "@/lib/hours/week";

const NO_SCREEN = "That screen no longer exists.";
const NO_LOCATION = "That location no longer exists.";
const SET_TIME_ZONE = "Edit the location first, to give it a ZIP code or time zone.";
const NOT_CANCELLABLE = "That license code can no longer be cancelled.";
const NO_DEVICE = "That Pi no longer exists or is retired.";

const HISTORY_LENGTH = 50;

/** A platform entry, attached to no organization. A Pi's own entry names the Pi. */
async function record(
  tx: Prisma.TransactionClient,
  actor: { type: "USER" | "SYSTEM"; id: string },
  action: string,
  targetType: "Device" | "LicenseCode" | "Screen",
  targetId: string,
  metadata: Prisma.InputJsonObject,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: null,
      actorType: actor.type,
      actorId: actor.id,
      action,
      targetType,
      targetId,
      metadata,
    },
  });
}

/**
 * The screen a Pi is to be given, created first when the target is a new one,
 * which counts against the customer's plan. A location without a real time zone
 * (see `realTimeZone`) would have a Pi install releases during business hours,
 * so no screen there is given to a Pi.
 */
export async function screenFor(
  target: ScreenTarget,
): Promise<{ screenId: string } | { error: string }> {
  const caller = await requirePlatform("devices.manage");
  const input = (target ?? {}) as { screenId?: unknown; locationId?: unknown; name?: unknown };

  // Prisma drops an `undefined` filter and takes an object as one, so only a
  // string may name a row.
  if (input.screenId !== undefined) {
    if (typeof input.screenId !== "string") return { error: NO_SCREEN };
    const screen = await prisma.screen.findUnique({
      where: { id: input.screenId, archivedAt: null },
      select: { id: true, location: { select: { timeZone: true } } },
    });
    if (!screen) return { error: NO_SCREEN };
    if (!realTimeZone(screen.location.timeZone)) return { error: SET_TIME_ZONE };
    return { screenId: screen.id };
  }

  if (typeof input.locationId !== "string") return { error: NO_LOCATION };
  const location = await prisma.location.findUnique({
    where: { id: input.locationId, archivedAt: null },
    select: { id: true, organizationId: true, timeZone: true },
  });
  if (!location) return { error: NO_LOCATION };
  if (!realTimeZone(location.timeZone)) return { error: SET_TIME_ZONE };

  const parsed = screenSchema.safeParse({ name: input.name, locationId: location.id });
  if (!parsed.success) return { error: "Enter a screen name." };
  const { name } = parsed.data;
  const { organizationId } = location;

  try {
    await assertCanAddScreen(organizationId);
  } catch (err) {
    if (err instanceof PlanLimitError) return { error: err.userMessage };
    throw err;
  }

  return prisma.$transaction(async (tx) => {
    if (!(await holdLocation(tx, location.id))) return { error: NO_LOCATION };
    // No pairing code: the Pi is sent this screen's token when it checks in.
    const screen = await tx.screen.create({
      data: { organizationId, locationId: location.id, name },
      select: { id: true },
    });
    await record(tx, { type: "USER", id: caller.id }, "device.screen.create", "Screen", screen.id, {
      organizationId,
      locationId: location.id,
      name,
    });
    return { screenId: screen.id };
  });
}

/**
 * A new license code, as `XXXX-XXXX-XXXX`. Only its hash is stored, so this is
 * the one time it can be read. With a target, the Pi that uses the code plays
 * that screen.
 */
export async function createLicenseCode(
  target: ScreenTarget | null,
): Promise<{ code: string } | { error: string }> {
  const caller = await requirePlatform("devices.manage");

  let screenId: string | null = null;
  if (target !== null) {
    const found = await screenFor(target);
    if ("error" in found) return found;
    screenId = found.screenId;
  }

  const code = generateLicenseCode();
  const hint = code.slice(-4);
  await prisma.$transaction(async (tx) => {
    const created = await tx.licenseCode.create({
      data: { codeHash: hashDeviceToken(code), hint, screenId, createdByUserId: caller.id },
    });
    await record(
      tx,
      { type: "USER", id: caller.id },
      "licenseCode.create",
      "LicenseCode",
      created.id,
      { hint, screenId },
    );
  });
  return { code: code.match(/.{4}/g)!.join("-") };
}

/** The codes that can still be used, the last made first, and what each is for. */
export async function listLicenseCodes(): Promise<LicenseCodeRow[]> {
  await requirePlatform("devices.manage");
  const codes = await prisma.licenseCode.findMany({
    where: { usedAt: null, cancelledAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      hint: true,
      createdAt: true,
      screen: {
        select: {
          name: true,
          archivedAt: true,
          location: { select: { name: true } },
          organization: { select: { name: true } },
        },
      },
    },
  });
  return codes.map(({ screen, ...code }) => {
    // A code made for a screen since removed is now for no screen.
    const target = screen?.archivedAt ? null : screen;
    return {
      ...code,
      customer: target?.organization.name ?? null,
      location: target?.location.name ?? null,
      screen: target?.name ?? null,
    };
  });
}

/** Stops an unused code from being used. */
export async function cancelLicenseCode(id: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");
  if (typeof id !== "string") return { error: NOT_CANCELLABLE };

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.licenseCode.updateMany({
      where: { id, usedAt: null, cancelledAt: null },
      data: { cancelledAt: new Date() },
    });
    if (count === 0) return { error: NOT_CANCELLABLE };
    const { hint } = await tx.licenseCode.findUniqueOrThrow({
      where: { id },
      select: { hint: true },
    });
    await record(tx, { type: "USER", id: caller.id }, "licenseCode.cancel", "LicenseCode", id, {
      hint,
    });
    return {};
  });
}

/**
 * Takes a license code and answers the Pi's new key, or null for a code that is
 * unknown, used or cancelled. A serial seen before keeps its row and gets the new
 * key in place of its old one. The Pi is given the screen it is already paired
 * with, or else the one the code was made for, taking it from any other Pi.
 * Anything that was waiting for the Pi is dropped.
 */
export async function enrolDevice({
  code,
  serial,
  screenToken,
}: EnrolInput): Promise<EnrolReply | null> {
  const codeHash = hashDeviceToken(normalizeCode(code));
  const { raw, hash } = newDeviceToken();

  return prisma.$transaction(async (tx) => {
    // Marking the code used is also the check, so two Pis cannot both pass it.
    const { count } = await tx.licenseCode.updateMany({
      where: { codeHash, usedAt: null, cancelledAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 0) return null;
    const license = await tx.licenseCode.findUniqueOrThrow({ where: { codeHash } });

    const screenTokenHash = screenToken ? hashDeviceToken(screenToken) : null;
    const paired = screenTokenHash
      ? await tx.screen.findUnique({
          where: { deviceTokenHash: screenTokenHash },
          select: { id: true },
        })
      : null;
    // A screen removed since the code was made is nobody's to play.
    const wanted = license.screenId
      ? await tx.screen.findUnique({
          where: { id: license.screenId, archivedAt: null },
          select: { id: true },
        })
      : null;
    const screenId = paired?.id ?? wanted?.id ?? null;
    // The condition names the screen, so a Pi just moved elsewhere keeps its new one.
    const [holder] = screenId
      ? await tx.device.updateManyAndReturn({
          where: { screenId, serial: { not: serial } },
          data: { screenId: null },
          select: { id: true },
        })
      : [];

    const data = {
      keyHash: hash,
      retiredAt: null,
      command: null,
      commandAt: null,
      releaseId: null,
      releaseFromVersion: null,
      releaseOrderedAt: null,
      installNow: false,
      // The token the Pi came with, if it is a screen's. A new one has none.
      screenTokenHash: paired ? screenTokenHash : null,
      ...(screenId && { screenId }),
    };
    let device = await tx.device.upsert({
      where: { serial },
      create: { serial, ...data },
      update: data,
    });
    // After the Pi rows (lock order). A screen removed just now is nobody's to play.
    if (screenId && !(await holdScreen(tx, screenId))) {
      device = await tx.device.update({
        where: { id: device.id },
        data: { screenId: null, screenTokenHash: null },
      });
    }
    await tx.licenseCode.update({ where: { id: license.id }, data: { deviceId: device.id } });
    await record(tx, { type: "SYSTEM", id: device.id }, "device.enrol", "Device", device.id, {
      serial,
      licenseCodeId: license.id,
      screenId: device.screenId,
      ...(holder && { previousDeviceId: holder.id }),
    });
    return { deviceKey: raw };
  });
}

/** The device that holds `key`, unless it is retired. */
export async function deviceFromKey(key: string): Promise<Device | null> {
  if (typeof key !== "string" || key === "") return null;
  return prisma.device.findFirst({ where: { keyHash: hashDeviceToken(key), retiredAt: null } });
}

function stateOf(
  { retiredAt, lastSeenAt }: Pick<Device, "retiredAt" | "lastSeenAt">,
  now: number,
): DeviceState {
  if (retiredAt) return "retired";
  return lastSeenAt && now - lastSeenAt.getTime() <= ONLINE_WITHIN_MS ? "online" : "offline";
}

/** A Pi that reports, on a screen that last said it sleeps. */
const asleepNow = (state: DeviceState, screen: { asleep: boolean } | null) =>
  state === "online" && !!screen?.asleep;

/** What the Pi last reported. Only the check-in route writes it, and it validates it. */
const reportOf = ({ report }: Pick<Device, "report">) => report as DeviceReport | null;

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/**
 * Every Pi, by serial number, with where it is. A filter that is empty or not
 * one of its kind is left out.
 */
export async function listDevices(filter?: {
  organizationId?: string;
  status?: DeviceState;
  version?: string;
}): Promise<DeviceRow[]> {
  await requirePlatform("devices.view");
  const input = (filter ?? {}) as Record<string, unknown>;
  const organizationId = text(input.organizationId);
  const version = text(input.version);
  const status = ["online", "offline", "retired"].find((state) => state === input.status);

  const devices = await prisma.device.findMany({
    where: {
      ...(organizationId && { screen: { organizationId } }),
      ...(version && { report: { path: ["playerVersion"], equals: version } }),
    },
    orderBy: { serial: "asc" },
    select: {
      id: true,
      serial: true,
      tag: true,
      report: true,
      lastSeenAt: true,
      retiredAt: true,
      screen: {
        select: {
          name: true,
          asleep: true,
          location: { select: { name: true } },
          organization: { select: { id: true, name: true } },
        },
      },
    },
  });

  const now = Date.now();
  return devices
    .map(({ id, serial, tag, report, lastSeenAt, retiredAt, screen }) => {
      const state = stateOf({ retiredAt, lastSeenAt }, now);
      return {
        id,
        serial,
        tag,
        organizationId: screen?.organization.id ?? null,
        customer: screen?.organization.name ?? null,
        location: screen?.location.name ?? null,
        screen: screen?.name ?? null,
        playerVersion: reportOf({ report })?.playerVersion ?? null,
        memoryBytes: reportOf({ report })?.memoryBytes ?? null,
        lastSeenAt,
        state,
        asleep: asleepNow(state, screen),
      };
    })
    .filter((row) => !status || row.state === status);
}

/**
 * What the Pi has yet to install, and whether it rolled back what it was last
 * sent. The second is read from the history, because a Pi that tried a release
 * has reported its version, which ends the order, before it rolls back.
 */
async function updateOf({
  id,
  releaseId,
  retiredAt,
  report,
}: Device): Promise<{ pendingRelease: string | null; updateFailed: boolean }> {
  const { playerVersion, failedVersion } = reportOf({ report }) ?? {};
  const [ordered, sent] = await Promise.all([
    releaseId
      ? prisma.release.findUnique({ where: { id: releaseId }, select: { version: true } })
      : null,
    prisma.auditLog.findFirst({
      where: { organizationId: null, targetType: "Device", targetId: id, action: "device.release" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { metadata: true },
    }),
  ]);
  const version = ordered?.version;
  return {
    pendingRelease:
      version && version !== playerVersion && version !== failedVersion ? version : null,
    updateFailed:
      !retiredAt &&
      !!failedVersion &&
      (sent?.metadata as { version?: string } | null)?.version === failedVersion,
  };
}

/** One Pi with its report, assignment, TV, release and history, or null when there is none. */
export async function deviceDetail(id: string): Promise<DeviceDetail | null> {
  await requirePlatform("devices.view");
  if (typeof id !== "string") return null;

  const device = await prisma.device.findUnique({
    where: { id },
    include: {
      screen: {
        select: {
          id: true,
          name: true,
          hours: true,
          asleep: true,
          location: { select: { name: true, timeZone: true } },
          organization: { select: { name: true } },
        },
      },
      tv: { select: { make: true, model: true, sizeInches: true, serial: true } },
    },
  });
  if (!device) return null;

  const entries = await prisma.auditLog.findMany({
    where: { organizationId: null, targetType: "Device", targetId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: HISTORY_LENGTH,
    select: {
      id: true,
      createdAt: true,
      action: true,
      actorType: true,
      actorId: true,
      metadata: true,
    },
  });
  const users = await prisma.user.findMany({
    where: {
      id: { in: entries.flatMap((e) => (e.actorType === "USER" && e.actorId ? [e.actorId] : [])) },
    },
    select: { id: true, name: true, email: true },
  });
  const names = new Map(users.map((user) => [user.id, user.name ?? user.email]));

  const { serial, tag, notes, lastSeenAt, enrolledAt, retiredAt, screen, tv } = device;
  const update = await updateOf(device);
  const state = stateOf(device, Date.now());
  return {
    id,
    serial,
    tag,
    notes,
    state,
    asleep: asleepNow(state, screen),
    lastSeenAt,
    enrolledAt,
    retiredAt,
    report: reportOf(device),
    screen: screen && {
      id: screen.id,
      name: screen.name,
      location: screen.location.name,
      customer: screen.organization.name,
      hours: parseWeek(screen.hours),
    },
    ...update,
    needsTimeZone:
      !!update.pendingRelease &&
      !!screen &&
      !realTimeZone(screen.location.timeZone) &&
      !installsNow(device, new Date()),
    tv,
    history: entries.map((entry) => ({
      id: entry.id,
      at: entry.createdAt,
      action: entry.action,
      by:
        entry.actorType === "USER"
          ? (names.get(entry.actorId ?? "") ?? "Former team member")
          : "System",
      command: (entry.metadata as { command?: DeviceCommand } | null)?.command ?? null,
      version: (entry.metadata as { version?: string } | null)?.version ?? null,
    })),
  };
}

/** Every customer with a location, for choosing where a Pi goes. */
export async function listTargets(): Promise<TargetCustomer[]> {
  await requirePlatform("devices.manage");
  const customers = await prisma.organization.findMany({
    where: { locations: { some: { archivedAt: null } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      locations: {
        where: { archivedAt: null },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          screens: {
            where: { archivedAt: null },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { id: true, name: true, device: { select: { serial: true, tag: true } } },
          },
        },
      },
    },
  });
  return customers.map((customer) => ({
    ...customer,
    locations: customer.locations.map((location) => ({
      ...location,
      screens: location.screens.map(({ device, ...screen }) => ({
        ...screen,
        heldBy: device ? (device.tag ?? device.serial) : null,
      })),
    })),
  }));
}

/**
 * The device with its row held until the transaction ends, or null when it is
 * gone or retired. Taken before any screen is written: see the lock order in
 * `lib/devices/checkin.ts`.
 */
async function hold(tx: Prisma.TransactionClient, id: string): Promise<Device | null> {
  if (typeof id !== "string") return null;
  const [device] = await tx.device.updateManyAndReturn({
    where: { id, retiredAt: null },
    data: { retiredAt: null },
  });
  return device ?? null;
}

/**
 * Ends the token this Pi was given, on whichever screen still has it, which need
 * not be the one it is assigned: a screen moved to another Pi keeps the old
 * Pi's token until the new one checks in. A token the Pi was not given is left,
 * as is one on `keeping`, the screen the Pi is being given back. Answers whether
 * there was one to end.
 */
async function endToken(
  tx: Prisma.TransactionClient,
  { screenTokenHash }: Device,
  keeping?: string,
): Promise<boolean> {
  if (!screenTokenHash) return false;
  const { count } = await tx.screen.updateMany({
    where: { deviceTokenHash: screenTokenHash, ...(keeping && { id: { not: keeping } }) },
    data: { deviceTokenHash: null, status: "UNPAIRED" },
  });
  return count > 0;
}

/** The screen was removed between being chosen and being given. */
class ScreenRemoved extends Error {}

/**
 * Gives a Pi a screen, existing or new. The screen's token is left alone: the Pi
 * replaces it when it next checks in, so a player paired with the screen's code
 * carries on until then.
 *
 * Another Pi that holds the screen does not carry on: at its next check-in it is
 * told that it has none and erases its content, whether or not this Pi is
 * online. So the screen is taken from it only when `confirmed` is true, and
 * otherwise nothing changes and the answer names it.
 */
export async function assignDevice(
  id: string,
  target: ScreenTarget,
  confirmed = false,
): Promise<{ error?: string; heldBy?: string }> {
  const caller = await requirePlatform("devices.manage");
  // Checked before `screenFor`, which creates the screen of a new target.
  const inService =
    typeof id === "string" &&
    (await prisma.device.findFirst({ where: { id, retiredAt: null }, select: { id: true } }));
  if (!inService) return { error: NO_DEVICE };
  const found = await screenFor(target);
  if ("error" in found) return found;
  const { screenId } = found;
  const actor = { type: "USER" as const, id: caller.id };

  try {
    return await prisma.$transaction(async (tx) => {
      const device = await hold(tx, id);
      if (!device) return { error: NO_DEVICE };
      if (device.screenId === screenId) return {};

      const others = { screenId, id: { not: id } };
      if (confirmed !== true) {
        const holder = await tx.device.findFirst({
          where: others,
          select: { serial: true, tag: true },
        });
        if (holder) return { heldBy: holder.tag ?? holder.serial };
      }
      // The condition names the screen, so a Pi just moved elsewhere keeps its new one.
      // Unconfirmed there is none, and one given the screen just now is not moved:
      // the database then refuses the update below.
      const holders =
        confirmed === true
          ? await tx.device.updateManyAndReturn({
              where: others,
              data: { screenId: null },
              select: { id: true, serial: true },
            })
          : [];
      // After the Pi rows (lock order). Thrown, so that no Pi is moved for nothing.
      if (!(await holdScreen(tx, screenId))) throw new ScreenRemoved();
      await tx.device.update({ where: { id }, data: { screenId } });
      await endToken(tx, device, screenId);

      for (const holder of holders) {
        await record(tx, actor, "device.unassign", "Device", holder.id, {
          serial: holder.serial,
          screenId,
        });
      }
      await record(tx, actor, "device.assign", "Device", id, {
        serial: device.serial,
        screenId,
        previousScreenId: device.screenId,
      });
      return {};
    });
  } catch (err) {
    if (err instanceof ScreenRemoved) return { error: NO_SCREEN };
    // Two Pis given the same screen at once: the database lets one have it.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "That screen was just given to another Pi. Try again." };
    }
    throw err;
  }
}

/**
 * Takes a Pi's screen from it, and ends its token wherever that still is. It
 * shows its waiting screen until it is given another.
 */
export async function unassignDevice(id: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");

  return prisma.$transaction(async (tx) => {
    const device = await hold(tx, id);
    if (!device) return { error: NO_DEVICE };
    const ended = await endToken(tx, device);
    if (!device.screenId && !ended) return {};
    await tx.device.update({ where: { id }, data: { screenId: null } });
    await record(tx, { type: "USER", id: caller.id }, "device.unassign", "Device", id, {
      serial: device.serial,
      screenId: device.screenId,
    });
    return {};
  });
}

/** Leaves a command for the Pi to collect when it next checks in. */
export async function sendCommand(id: string, command: DeviceCommand): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");
  if (!DEVICE_COMMANDS.includes(command)) return { error: "Choose restart player or restart Pi." };

  return prisma.$transaction(async (tx) => {
    const device = await hold(tx, id);
    if (!device) return { error: NO_DEVICE };
    await tx.device.update({ where: { id }, data: { command, commandAt: new Date() } });
    await record(tx, { type: "USER", id: caller.id }, "device.command", "Device", id, {
      serial: device.serial,
      command,
    });
    return {};
  });
}

/**
 * Revokes a Pi's key, so it can no longer check in, and ends the screen token it
 * was given, so it can no longer play. A new license code brings it back.
 */
export async function retireDevice(id: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");

  return prisma.$transaction(async (tx) => {
    const device = await hold(tx, id);
    if (!device) return { error: NO_DEVICE };
    await tx.device.update({
      where: { id },
      data: {
        keyHash: null,
        screenId: null,
        screenTokenHash: null,
        command: null,
        commandAt: null,
        releaseId: null,
        releaseFromVersion: null,
        releaseOrderedAt: null,
        installNow: false,
        retiredAt: new Date(),
      },
    });
    await endToken(tx, device);
    await record(tx, { type: "USER", id: caller.id }, "device.retire", "Device", id, {
      serial: device.serial,
      screenId: device.screenId,
    });
    return {};
  });
}

/**
 * Gives the screen a Pi plays working hours of its own, or with an empty
 * `field` those of its location. `screenId` is the screen the page showed: a Pi
 * moved since then may be another customer's, and is left alone.
 */
export async function saveDeviceHours(
  id: string,
  screenId: string,
  field: string,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");
  const hours = hoursColumn(field);
  if (hours === null) return { error: BAD_HOURS };

  return prisma.$transaction(async (tx) => {
    const device = await hold(tx, id);
    if (!device) return { error: NO_DEVICE };
    if (!device.screenId || device.screenId !== screenId) {
      return { error: "This Pi has another screen now. Reload the page." };
    }
    if (Array.isArray(hours)) {
      const screen = await tx.screen.findUniqueOrThrow({
        where: { id: screenId },
        select: { location: { select: { timeZone: true } } },
      });
      if (!realTimeZone(screen.location.timeZone)) return { error: NO_CLOCK };
    }
    await tx.screen.update({ where: { id: screenId }, data: { hours } });
    await record(tx, { type: "USER", id: caller.id }, "device.hours", "Device", id, {
      serial: device.serial,
      screenId: device.screenId,
    });
    return {};
  });
}

/** The team's own label and note for a Pi, retired or not. */
export async function saveDeviceDetails(
  id: string,
  details: { tag: string; notes: string },
): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");
  const gone = { error: "That Pi no longer exists." };
  if (typeof id !== "string") return gone;
  const parsed = deviceDetailsSchema.safeParse(details);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the tag and notes." };
  }

  return prisma.$transaction(async (tx) => {
    const [device] = await tx.device.updateManyAndReturn({
      where: { id },
      data: parsed.data,
      select: { serial: true },
    });
    if (!device) return gone;
    await record(tx, { type: "USER", id: caller.id }, "device.update", "Device", id, {
      serial: device.serial,
      ...parsed.data,
    });
    return {};
  });
}
