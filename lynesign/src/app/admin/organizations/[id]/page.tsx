import type { MembershipStatus, Role } from "@prisma/client";

import { getOrganization } from "@/lib/admin/organizations";
import { Heading } from "@/components/app/heading";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { openOrganizationAction } from "@/app/admin/actions";
import { orgFacts } from "@/app/admin/facts";
import { AccountActions } from "@/app/admin/organizations/[id]/account-actions";

export const metadata = { title: "Organization" };

const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Manager",
  CONTENT_MANAGER: "Content manager",
  VIEWER: "Viewer",
};

const STATUS_LABELS: Record<MembershipStatus, string> = {
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
};

/** One organization: the facts from the list, its members, and the account changes. */
export default async function AdminOrganizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const org = await getOrganization(id);

  return (
    <div className="space-y-8">
      <PageHeader
        title={org.name}
        actions={
          <form action={openOrganizationAction.bind(null, org.id)}>
            <Button type="submit">Open</Button>
          </form>
        }
      />

      <dl className="grid gap-4 rounded-md border border-hairline bg-surface p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {orgFacts(org).map(({ label, value }) => (
          <div key={label}>
            <dt className="text-body">{label}</dt>
            <dd className="font-medium text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3">
        <Heading as="h2" lead="Account" />
        {/* Keyed, so the form starts again from a plan or reason changed elsewhere. */}
        <AccountActions
          key={`${org.planKey}:${org.freeReason}`}
          organizationId={org.id}
          name={org.name}
          access={org.access}
          onTrial={org.onTrial}
          screensPaired={org.screensPaired}
          planKey={org.planKey === "TRIAL" ? null : org.planKey}
          freeReason={org.freeReason}
        />
      </section>

      <section className="space-y-3">
        <Heading as="h2" lead="Members" />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {org.members.map((member) => (
              <TableRow key={member.email}>
                <TableCell>{member.name ?? member.email}</TableCell>
                <TableCell>{member.email}</TableCell>
                <TableCell>{ROLE_LABELS[member.role]}</TableCell>
                <TableCell>{STATUS_LABELS[member.status]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}
