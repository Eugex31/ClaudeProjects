import { format } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import { listTeam } from "@/lib/platform/team";
import { PageHeader } from "@/components/app/page-header";
import { InviteTeamDialog, TeamTable } from "@/app/admin/team/team-table";

export const metadata = { title: "Team" };

/** LyneSign's own team and the invitations still open. For an Owner only. */
export default async function AdminTeamPage() {
  const caller = await requirePlatform("team.manage");
  const { members, invitations, removed } = await listTeam();

  return (
    <div className="space-y-8">
      <PageHeader
        title="Team"
        description="Everyone who can use the platform admin area. Invite people by email and set what each can do with their role."
        actions={<InviteTeamDialog />}
      />

      <TeamTable
        selfId={caller.id}
        members={members.map(({ joinedAt, ...member }) => ({
          ...member,
          joined: format(joinedAt, "d MMM yyyy"),
        }))}
        invitations={invitations}
        removed={removed}
      />
    </div>
  );
}
