/** Fixtures for network campaigns. */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";

/** A picture campaign on every customer, everywhere, all the time, unless told otherwise. */
export function networkCampaign(over: Partial<Prisma.NetworkCampaignCreateInput> = {}) {
  const mediaId = randomUUID().replaceAll("-", "");
  return prisma.networkCampaign.create({
    data: {
      name: "Vote",
      advertiser: "Friends of Pat",
      mediaId,
      mediaKey: `platform/network/${mediaId}.png`,
      kind: "IMAGE",
      startsOn: new Date("2000-01-01T00:00:00Z"),
      endsOn: new Date("2999-12-31T00:00:00Z"),
      allCustomers: true,
      organizationIds: [],
      states: [],
      ...over,
    },
  });
}
