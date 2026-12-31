/**
 * The TVs LyneSign owns, entered by hand. Every export calls `requirePlatform`
 * before it touches the database. `saveTv`'s form arrives through a server
 * action, so it is not trusted to be one.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { tvSchema } from "@/lib/validation/devices";

const NOT_FOUND = "That TV no longer exists.";
const NOT_IN_SERVICE = "Choose a Pi that is in service.";

export type TvRow = {
  id: string;
  make: string;
  model: string;
  sizeInches: number | null;
  serial: string | null;
  notes: string | null;
  deviceId: string | null;
  device: { serial: string; tag: string | null } | null;
};

/** Every TV, by make and model, with the Pi it is with. */
export async function listTvs(): Promise<TvRow[]> {
  await requirePlatform("devices.view");
  return prisma.tv.findMany({
    orderBy: [{ make: "asc" }, { model: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      make: true,
      model: true,
      sizeInches: true,
      serial: true,
      notes: true,
      deviceId: true,
      device: { select: { serial: true, tag: true } },
    },
  });
}

/**
 * Adds a TV, or with an `id` field saves over one. Fields: `make`, `model`,
 * `sizeInches`, `serial`, `notes` and `deviceId`, the last four possibly empty.
 */
export async function saveTv(formData: FormData): Promise<{ error?: string }> {
  const caller = await requirePlatform("devices.manage");
  if (!(formData instanceof FormData)) return { error: "Check the TV's details." };

  const field = (name: string) => formData.get(name) ?? "";
  const parsed = tvSchema.safeParse({
    make: field("make"),
    model: field("model"),
    sizeInches: field("sizeInches"),
    serial: field("serial"),
    notes: field("notes"),
    deviceId: field("deviceId"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the TV's details." };
  }
  const data = parsed.data;

  const id = formData.get("id");
  let linked: string | null = null;
  if (id !== null) {
    const found =
      typeof id === "string" &&
      (await prisma.tv.findUnique({ where: { id }, select: { deviceId: true } }));
    if (!found) return { error: NOT_FOUND };
    linked = found.deviceId;
  }

  // A link the TV already has stays, even once its Pi is retired.
  if (data.deviceId && data.deviceId !== linked) {
    const device = await prisma.device.findFirst({
      where: { id: data.deviceId, retiredAt: null },
      select: { id: true },
    });
    if (!device) return { error: NOT_IN_SERVICE };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const tv =
        typeof id === "string"
          ? await tx.tv.update({ where: { id }, data })
          : await tx.tv.create({ data });
      await tx.auditLog.create({
        data: {
          organizationId: null,
          actorType: "USER",
          actorId: caller.id,
          action: typeof id === "string" ? "tv.update" : "tv.create",
          targetType: "Tv",
          targetId: tv.id,
          metadata: data,
        },
      });
    });
  } catch (err) {
    // A Pi has one TV at most.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { error: "That Pi already has another TV." };
    }
    throw err;
  }
  return {};
}
