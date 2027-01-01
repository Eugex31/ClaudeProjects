import { describe, it, expect } from "vitest";
import type { PlatformRole } from "@prisma/client";
import {
  platformCan,
  PLATFORM_ROLE_LABELS,
  VISIT_ROLE,
  type PlatformPermission,
} from "@/lib/platform/permissions";

/** Who may do what, as the design has it. */
const TABLE: Record<PlatformPermission, PlatformRole[]> = {
  "org.view": ["OWNER", "MANAGER", "SUPPORT"],
  "org.open": ["OWNER", "MANAGER", "SUPPORT"],
  "trial.extend": ["OWNER", "MANAGER", "SUPPORT"],
  "trial.extendFreely": ["OWNER"],
  "plan.change": ["OWNER", "MANAGER"],
  "plan.free": ["OWNER"],
  "org.suspend": ["OWNER", "MANAGER"],
  "team.manage": ["OWNER"],
  "breaks.manage": ["OWNER", "MANAGER"],
  "network.manage": ["OWNER", "MANAGER"],
  "devices.view": ["OWNER", "MANAGER", "SUPPORT"],
  "devices.manage": ["OWNER", "MANAGER"],
  "releases.publish": ["OWNER"],
};

const ROLES: PlatformRole[] = ["OWNER", "MANAGER", "SUPPORT"];
const PERMISSIONS = Object.keys(TABLE) as PlatformPermission[];

const CELLS = PERMISSIONS.flatMap((permission) =>
  ROLES.map((role) => [role, permission, TABLE[permission].includes(role)] as const),
);

describe("platform permissions", () => {
  it.each(CELLS)("%s, %s: %s", (role, permission, allowed) => {
    expect(platformCan(role, permission)).toBe(allowed);
  });

  it.each(PERMISSIONS)("no role, %s: false", (permission) => {
    expect(platformCan(null, permission)).toBe(false);
  });

  it("maps each admin role to the customer role it acts as", () => {
    expect(VISIT_ROLE).toEqual({ OWNER: "OWNER", MANAGER: "ADMIN", SUPPORT: "MANAGER" });
  });

  it("names each role", () => {
    expect(PLATFORM_ROLE_LABELS).toEqual({ OWNER: "Owner", MANAGER: "Manager", SUPPORT: "Support" });
  });
});
