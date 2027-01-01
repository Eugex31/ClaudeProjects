import { format, parseISO } from "date-fns";

import { reportRange } from "@/lib/analytics/range";
import { requirePlatform } from "@/lib/auth/context";
import { latestDayAnywhere } from "@/lib/platform/exports";
import {
  listCampaigns,
  listCustomers,
  listDeletedCampaignsShown,
} from "@/lib/platform/network";
import { storage } from "@/lib/storage";
import { ExportForm } from "@/components/app/export-controls";
import { PageHeader } from "@/components/app/page-header";
import { CampaignDialog, CampaignTable } from "@/app/admin/network/network-view";

export const metadata = { title: "Network campaigns" };

/** A date column comes back as midnight UTC, so the day is read from that. */
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const shownDay = (date: Date) => format(parseISO(dayOf(date)), "d MMM yyyy");

/** The ads LyneSign runs across its customers' screens. For an Owner or a Manager. */
export default async function AdminNetworkPage() {
  await requirePlatform("network.manage");
  const [campaigns, customers, deleted] = await Promise.all([
    listCampaigns(),
    listCustomers(),
    listDeletedCampaignsShown(),
  ]);
  const { fromDay, toDay } = reportRange(null, null, await latestDayAnywhere());
  const nameOf = new Map(customers.map((customer) => [customer.id, customer.name]));
  const rows = await Promise.all(
    campaigns.map(async ({ mediaKey, startsOn, endsOn, ...campaign }) => ({
      ...campaign,
      mediaUrl: await storage.createDownloadUrl(mediaKey, 3600),
      startsOn: dayOf(startsOn),
      endsOn: dayOf(endsOn),
      dates: `${shownDay(startsOn)} to ${shownDay(endsOn)}`,
      who: campaign.allCustomers
        ? "All customers"
        : campaign.organizationIds.flatMap((id) => nameOf.get(id) ?? []).join(", "),
    })),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Network campaigns"
        description="Your own ads on your customers' screens, between their content, as often as each campaign says."
        actions={<CampaignDialog customers={customers} />}
      />
      <CampaignTable campaigns={rows} customers={customers} />
      <ExportForm
        action="/api/admin/export/network"
        label="Export plays"
        from={fromDay}
        to={toDay}
      >
        <label className="flex flex-col gap-1 text-sm text-body">
          Campaign
          <select
            name="campaign"
            className="h-9 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">All campaigns</option>
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.advertiser})
              </option>
            ))}
            {deleted.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.advertiser}), deleted
              </option>
            ))}
          </select>
        </label>
      </ExportForm>
    </div>
  );
}
