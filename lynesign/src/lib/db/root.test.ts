import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { pgPool, prisma } from "@/lib/db/root";

// Start every pooled session away from UTC, as a database with another default
// time zone would. node-postgres sends PGOPTIONS when it opens a connection.
// Without this the suite passes by luck on a server that already runs in UTC.
process.env.PGOPTIONS = "-c TimeZone=Africa/Lagos";

/** No driver adapter, so it exchanges instants with Postgres correctly. */
const native = new PrismaClient();

const instant = new Date("2026-12-27T14:23:40.123Z");
const created: string[] = [];

function organization() {
  const id = `utc-${randomUUID()}`;
  created.push(id);
  return { id, name: "Time zone", slug: id, suspendedAt: instant };
}

afterAll(async () => {
  await native.organization.deleteMany({ where: { id: { in: created } } });
  await native.$disconnect();
});

describe("instants through the pg adapter", () => {
  it("stores the instant that was written", async () => {
    const data = organization();
    await prisma.organization.create({ data });

    const stored = await native.organization.findUniqueOrThrow({ where: { id: data.id } });

    expect(stored.suspendedAt).toEqual(instant);
  });

  it("reads the instant the database holds", async () => {
    const data = organization();
    await native.organization.create({ data });

    const read = await prisma.organization.findUniqueOrThrow({ where: { id: data.id } });

    expect(read.suspendedAt).toEqual(instant);
  });

  it("runs every pooled connection on UTC", async () => {
    const clients = await Promise.all([pgPool.connect(), pgPool.connect(), pgPool.connect()]);
    try {
      for (const client of clients) {
        const { rows } = await client.query("SHOW TimeZone");
        expect(rows[0].TimeZone).toBe("UTC");
      }
    } finally {
      for (const client of clients) client.release();
    }
  });
});
