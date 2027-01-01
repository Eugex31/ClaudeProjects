import Link from "next/link";

import { requireOrg } from "@/lib/auth/context";
import { getRecentActivity } from "@/lib/dashboard";
import { PageHeader } from "@/components/app/page-header";
import { RecentActivity } from "@/components/app/recent-activity";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Recent activity" };

/** What was last done in the organization, reached from the dashboard. */
export default async function ActivityPage() {
  const ctx = await requireOrg();
  const items = await getRecentActivity(ctx.organizationId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recent"
        accent="activity"
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
        }
      />
      <RecentActivity items={items} />
    </div>
  );
}
