import { describe, expect, it } from "vitest";

import { orgFacts } from "@/app/admin/facts";
import type { AdminOrgRow } from "@/lib/admin/organizations";

const row: AdminOrgRow = {
  id: "o1",
  name: "Acme",
  // Both ends of a UTC day, so a date read in local time shows in one of them.
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  planKey: null,
  planName: null,
  freeReason: null,
  access: "trialEnded",
  trialEndsAt: new Date("2027-01-05T23:59:59.999Z"),
  screensOnline: 1,
  screensTotal: 3,
  users: 2,
  storageUsedBytes: BigInt(1610612736),
  storageLimitBytes: BigInt(10737418240),
};

describe("orgFacts", () => {
  it("lists an organization in row order, as text, with UTC dates", () => {
    expect(orgFacts(row)).toEqual([
      { label: "Created", value: "1 Dec 2026" },
      { label: "Plan", value: "No plan" },
      { label: "Access", value: "Trial ended" },
      { label: "Trial ends", value: "5 Jan 2027" },
      { label: "Screens online", value: "1 of 3" },
      { label: "Users", value: "2" },
      { label: "Storage", value: "1.5 GB of 10 GB" },
    ]);
  });

  it("marks a free account and ends with why it is free", () => {
    const facts = orgFacts({ ...row, planKey: "GROWTH", planName: "Growth", freeReason: "Non-profit" });

    expect(facts).toContainEqual({ label: "Plan", value: "Growth (free)" });
    // Last, so the list page can line the reason up under a column of its own.
    expect(facts.at(-1)).toEqual({ label: "Free because", value: "Non-profit" });
  });

  it("says nothing about free for a paying account", () => {
    const facts = orgFacts({ ...row, planKey: "GROWTH", planName: "Growth" });

    expect(facts).toContainEqual({ label: "Plan", value: "Growth" });
    expect(facts.map(({ label }) => label)).not.toContain("Free because");
  });

  it("says when there is no trial end and no storage limit", () => {
    const facts = orgFacts({ ...row, trialEndsAt: null, storageLimitBytes: null });

    expect(facts).toContainEqual({ label: "Trial ends", value: "None" });
    expect(facts).toContainEqual({ label: "Storage", value: "1.5 GB of unlimited" });
  });
});
