/**
 * What each role on LyneSign's own team may do in the platform admin area, and
 * what it acts as inside a customer's account. Inside an open account the
 * customer's role rules (`src/lib/rbac`) decide everything.
 */

import type { PlatformRole, Role } from "@prisma/client";

export type PlatformPermission =
  | "org.view"
  | "org.open"
  | "trial.extend"
  | "trial.extendFreely"
  | "plan.change"
  | "plan.free"
  | "org.suspend"
  | "team.manage"
  | "breaks.manage"
  | "network.manage"
  | "devices.view"
  | "devices.manage"
  | "releases.publish";

const EVERYONE: PlatformRole[] = ["OWNER", "MANAGER", "SUPPORT"];
const MANAGERS_UP: PlatformRole[] = ["OWNER", "MANAGER"];
const OWNERS: PlatformRole[] = ["OWNER"];

const ALLOWED: Record<PlatformPermission, PlatformRole[]> = {
  "org.view": EVERYONE,
  "org.open": EVERYONE,
  "trial.extend": EVERYONE,
  "trial.extendFreely": OWNERS,
  "plan.change": MANAGERS_UP,
  "plan.free": OWNERS,
  "org.suspend": MANAGERS_UP,
  "team.manage": OWNERS,
  "breaks.manage": MANAGERS_UP,
  "network.manage": MANAGERS_UP,
  "devices.view": EVERYONE,
  "devices.manage": MANAGERS_UP,
  "releases.publish": OWNERS,
};

export function platformCan(role: PlatformRole | null, permission: PlatformPermission): boolean {
  return role !== null && ALLOWED[permission].includes(role);
}

/** The customer role each platform role acts as inside an open account. */
export const VISIT_ROLE: Record<PlatformRole, Role> = {
  OWNER: "OWNER",
  MANAGER: "ADMIN",
  SUPPORT: "MANAGER",
};

export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  OWNER: "Owner",
  MANAGER: "Manager",
  SUPPORT: "Support",
};
