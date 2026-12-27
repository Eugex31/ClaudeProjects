import type { SubscriptionStatus } from "@prisma/client";

export type AccessState = "active" | "suspended" | "trialEnded";

/**
 * Whether an organization may use the platform at `now`. Suspension wins over an
 * ended trial. A trial is over from its end instant on; one with no end date
 * stays open, as does an organization with no Subscription row.
 */
export function accessState(
  org: { suspendedAt: Date | null },
  subscription: { status: SubscriptionStatus; trialEndsAt: Date | null } | null,
  now: Date,
): AccessState {
  if (org.suspendedAt) return "suspended";
  if (subscription?.status === "TRIALING" && subscription.trialEndsAt && subscription.trialEndsAt <= now) {
    return "trialEnded";
  }
  return "active";
}
