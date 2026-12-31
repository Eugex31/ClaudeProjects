import type { PlatformRole } from "@prisma/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import AdminLocationsPage from "@/app/admin/locations/page";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

let platformRole: PlatformRole | null = "SUPPORT";
vi.mock("@/lib/auth/session", () => ({
  getServerAuth: async () => ({ user: { id: "admin-1", email: "admin@x.test", platformRole } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

afterEach(cleanup);
// The page lists every organization, so another test's locations would show too.
beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

async function shop(name: string, address: Record<string, unknown> = {}) {
  const { org } = await makeOrg();
  await prisma.organization.update({ where: { id: org.id }, data: { name: `${name} Inc` } });
  const location = await prisma.location.create({
    data: { organizationId: org.id, name, ...address },
  });
  await prisma.screen.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      name: "Front",
      status: "ONLINE",
      deviceTokenHash: `${location.id}-front`,
      lastSeenAt: new Date(),
    },
  });
  await prisma.screen.create({
    data: { organizationId: org.id, locationId: location.id, name: "Spare" },
  });
}

describe("AdminLocationsPage", () => {
  it("lists every organization's locations with where they are", async () => {
    platformRole = "SUPPORT";
    await shop("Aaa Wash", {
      addressLine1: "7088 Bissonnet St",
      city: "Houston",
      region: "TX",
      postalCode: "77074",
      timeZone: "America/Chicago",
      hours: [null, [540, 1020], [540, 1020], [540, 1020], [540, 1020], [540, 1020], null],
    });
    await shop("Aaa Zed");

    render(await AdminLocationsPage());

    const row = (name: string) => screen.getByRole("cell", { name }).closest("tr")!;
    const cells = (name: string) =>
      within(row(name))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("Aaa Wash")).toEqual([
      "Aaa Wash Inc",
      "Aaa Wash",
      "7088 Bissonnet St, Houston, TX 77074",
      "America/Chicago",
      "Mon-Fri 9 AM-5 PM",
      "2",
      "1",
      "0",
      "1",
    ]);
    expect(cells("Aaa Zed")[2]).toBe("No addressNo weather: add a city and state");
  });

  it("is for the team only", async () => {
    platformRole = null;
    await expect(AdminLocationsPage()).rejects.toThrow();
  });
});
