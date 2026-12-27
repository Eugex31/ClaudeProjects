import { format } from "date-fns";

import type { AccessState } from "@/lib/access";
import type { AdminOrgRow } from "@/lib/admin/organizations";
import { formatBytes } from "@/lib/format";

const ACCESS_LABELS: Record<AccessState, string> = {
  active: "Active",
  suspended: "Suspended",
  trialEnded: "Trial ended",
};

/** A trial ends on a UTC day, so local time could name the day after. */
function utcDay(date: Date): string {
  const day = new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return format(day, "d MMM yyyy");
}

/** What both admin pages show about an organization besides its name, as text. */
export function orgFacts(org: AdminOrgRow): { label: string; value: string }[] {
  const limit = org.storageLimitBytes === null ? "unlimited" : formatBytes(org.storageLimitBytes);
  const plan = org.planName ?? "No plan";
  const facts = [
    { label: "Created", value: utcDay(org.createdAt) },
    { label: "Plan", value: org.freeReason === null ? plan : `${plan} (free)` },
    { label: "Access", value: ACCESS_LABELS[org.access] },
    { label: "Trial ends", value: org.trialEndsAt ? utcDay(org.trialEndsAt) : "None" },
    { label: "Screens online", value: `${org.screensOnline} of ${org.screensTotal}` },
    { label: "Users", value: String(org.users) },
    { label: "Storage", value: `${formatBytes(org.storageUsedBytes)} of ${limit}` },
  ];
  // Kept last: the list page's columns are those of its longest row.
  if (org.freeReason !== null) facts.push({ label: "Free because", value: org.freeReason });
  return facts;
}
