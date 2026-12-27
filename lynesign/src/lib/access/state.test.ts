import { describe, it, expect } from "vitest";
import { accessState, getAccessState } from "@/lib/access";
import { seedPlans } from "@/test/helpers/db";
import { makeOrg } from "@/test/helpers/orgs";

const now = new Date("2026-12-27T12:00:00Z");
const trial = (end: string | null) => ({ status: "TRIALING" as const, trialEndsAt: end ? new Date(end) : null });
const open = { suspendedAt: null };

describe("accessState", () => {
  it("is active without a subscription", () => {
    expect(accessState(open, null, now)).toBe("active");
  });
  it("is active while the trial runs or has no end date", () => {
    expect(accessState(open, trial("2026-12-28T00:00:00Z"), now)).toBe("active");
    expect(accessState(open, trial(null), now)).toBe("active");
  });
  it("ends a trial at its end instant", () => {
    expect(accessState(open, trial("2026-12-27T12:00:00Z"), now)).toBe("trialEnded");
  });
  it("ignores the trial end date once the subscription is not trialing", () => {
    expect(accessState(open, { status: "ACTIVE", trialEndsAt: new Date("2020-01-01") }, now)).toBe("active");
  });
  it("reports suspension ahead of an ended trial", () => {
    expect(accessState({ suspendedAt: now }, trial("2020-01-01T00:00:00Z"), now)).toBe("suspended");
  });
});

describe("getAccessState", () => {
  it("reads the suspension from the database", async () => {
    const suspended = await makeOrg({ suspendedAt: new Date() });
    const active = await makeOrg();
    expect(await getAccessState(suspended.org.id)).toBe("suspended");
    expect(await getAccessState(active.org.id)).toBe("active");
  });
  it("reads the trial end from the subscription", async () => {
    await seedPlans();
    const { org } = await makeOrg({
      subscription: { planKey: "TRIAL", status: "TRIALING", trialEndsAt: now },
    });
    expect(await getAccessState(org.id, now)).toBe("trialEnded");
    expect(await getAccessState(org.id, new Date(now.getTime() - 1))).toBe("active");
  });
});
