"use client";

import * as React from "react";
import Link from "next/link";
import { Copy, UserPlus } from "lucide-react";
import { toast } from "sonner";
import type { PlatformRole } from "@prisma/client";

import {
  cancelInvitationAction,
  changeTeamRoleAction,
  inviteTeamMemberAction,
  invitedCustomersAction,
  removeTeamMemberAction,
} from "@/app/admin/team/actions";
import { ROLE_LABELS } from "@/app/(app)/users/members-table";
import type { InvitedCustomer } from "@/lib/platform/team";
import { PLATFORM_ROLE_LABELS } from "@/lib/platform/permissions";
import { Heading } from "@/components/app/heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface TeamTableProps {
  /** The signed-in Owner, who cannot remove themselves. */
  selfId: string;
  members: {
    userId: string;
    name: string | null;
    email: string;
    role: PlatformRole;
    joined: string;
  }[];
  invitations: {
    id: string;
    email: string;
    role: PlatformRole;
    url: string;
    expired: boolean;
  }[];
  removed: { userId: string; name: string | null; email: string }[];
}

type Member = TeamTableProps["members"][number];

/** A change that is made only once the Owner has confirmed it. A null `role` removes. */
type Change = { member: Member; role: PlatformRole | null };

const nameOf = (member: { name: string | null; email: string }) => member.name ?? member.email;

/** Where an invited address stands, as a line of the list. */
function standing({ role, pending, via }: InvitedCustomer): string {
  const now = role ? `has access as ${ROLE_LABELS[role]}` : pending ? "invitation still open" : "no access";
  return via ? `${now} (invited by ${via})` : now;
}

/** The server cancels every open invitation when an Owner stops being one. */
const INVITATIONS_CANCELLED =
  "Every open invitation is cancelled too, as an Owner has seen the links. Send them again.";

function RoleSelect({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id?: string;
  label?: string;
  value: PlatformRole;
  disabled?: boolean;
  onChange: (role: PlatformRole) => void;
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(role) => onChange(role as PlatformRole)}>
      <SelectTrigger id={id} aria-label={label} className="w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(PLATFORM_ROLE_LABELS).map(([role, roleLabel]) => (
          <SelectItem key={role} value={role}>
            {roleLabel}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * The team and the open invitations, with what the Owner can do to each. Removing
 * someone and demoting an Owner ask first. A refusal from the server is shown
 * above the tables. After a removal, whoever the person had invited into customer
 * accounts is listed, and the list can be opened again from the removed people.
 */
export function TeamTable({ selfId, members, invitations, removed }: TeamTableProps) {
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<Change | null>(null);
  // Invitation links the browser would not copy, shown to be copied by hand.
  const [shown, setShown] = React.useState<string | null>(null);
  const [left, setLeft] = React.useState<{ name: string; invited: InvitedCustomer[] } | null>(null);

  function run<T extends { error?: string }>(
    action: () => Promise<T>,
    done: string,
    then?: (result: T) => void,
  ) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      setConfirming(null);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(done);
      then?.(result);
    });
  }

  function apply({ member, role }: Change) {
    if (role) {
      run(
        () => changeTeamRoleAction(member.userId, role),
        `${nameOf(member)} is now ${PLATFORM_ROLE_LABELS[role]}.`,
      );
    } else {
      run(
        () => removeTeamMemberAction(member.userId),
        `${nameOf(member)} was removed from the team.`,
        ({ invited }) => invited && setLeft({ name: nameOf(member), invited }),
      );
    }
  }

  function showInvited(userId: string, name: string) {
    setError(null);
    startTransition(async () => {
      const result = await invitedCustomersAction(userId);
      if (result.error) {
        setError(result.error);
        return;
      }
      setLeft({ name, invited: result.invited ?? [] });
    });
  }

  async function copy(id: string, url: string) {
    try {
      // Absent over plain http on anything but this machine.
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      setShown(id);
    }
  }

  return (
    <>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => (
            <TableRow key={member.userId}>
              <TableCell>{nameOf(member)}</TableCell>
              <TableCell>{member.email}</TableCell>
              <TableCell>
                <RoleSelect
                  label={`Role for ${nameOf(member)}`}
                  value={member.role}
                  disabled={pending}
                  onChange={(role) =>
                    member.role === "OWNER"
                      ? setConfirming({ member, role })
                      : apply({ member, role })
                  }
                />
              </TableCell>
              <TableCell>{member.joined}</TableCell>
              <TableCell className="text-right">
                <Button
                  variant="destructive"
                  size="sm"
                  aria-label={`Remove ${nameOf(member)}`}
                  disabled={pending || member.userId === selfId}
                  onClick={() => setConfirming({ member, role: null })}
                >
                  Remove
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <section className="space-y-3">
        <Heading as="h2" lead="Pending invitations" />
        {invitations.length === 0 ? (
          <p className="text-sm text-body">No invitations are waiting to be accepted.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell>
                    {invitation.email}
                    {shown === invitation.id && !invitation.expired ? (
                      <p className="max-w-md text-xs break-all whitespace-normal text-body select-all">
                        {invitation.url}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{PLATFORM_ROLE_LABELS[invitation.role]}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{invitation.expired ? "Expired" : "Invited"}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      {invitation.expired ? null : (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Copy link for ${invitation.email}`}
                          onClick={() => copy(invitation.id, invitation.url)}
                        >
                          <Copy aria-hidden />
                          Copy link
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Cancel invitation for ${invitation.email}`}
                        disabled={pending}
                        onClick={() =>
                          run(() => cancelInvitationAction(invitation.id), "Invitation cancelled.")
                        }
                      >
                        Cancel
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      {removed.length > 0 ? (
        <section className="space-y-3">
          <Heading as="h2" lead="Removed" />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {removed.map((person) => (
                <TableRow key={person.userId}>
                  <TableCell>{nameOf(person)}</TableCell>
                  <TableCell>{person.email}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Customer invitations sent by ${nameOf(person)}`}
                      disabled={pending}
                      onClick={() => showInvited(person.userId, nameOf(person))}
                    >
                      Customer invitations
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {confirming.role
                  ? `Change the role of ${nameOf(confirming.member)}`
                  : `Remove ${nameOf(confirming.member)}`}
              </DialogTitle>
              <DialogDescription>
                {confirming.role
                  ? `${nameOf(confirming.member)} goes from Owner to ${PLATFORM_ROLE_LABELS[confirming.role]}. `
                  : "They are signed out at once and cannot sign in again. Inviting them again restores them. Customer invitations they sent that are still open are cancelled. "}
                {confirming.role && confirming.member.userId === selfId
                  ? "You will lose the Team page. "
                  : null}
                {confirming.member.role === "OWNER" ? INVITATIONS_CANCELLED : null}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="destructive" disabled={pending} onClick={() => apply(confirming)}>
                {confirming.role ? "Change role" : "Remove member"}
              </Button>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={left !== null} onOpenChange={(open) => !open && setLeft(null)}>
        {left ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Customer invitations {left.name} sent</DialogTitle>
              <DialogDescription>
                {left.invited.length > 0
                  ? "Remove an address you do not recognise from that customer's Users page, which also cancels the invitations it sent."
                  : "They invited no one into a customer account."}
              </DialogDescription>
            </DialogHeader>
            <ul className="max-h-64 space-y-1 overflow-y-auto text-sm break-all">
              {left.invited.map((entry) => (
                <li key={`${entry.organizationId} ${entry.email}`}>
                  {entry.email},{" "}
                  <Link className="underline" href={`/admin/organizations/${entry.organizationId}`}>
                    {entry.organization}
                  </Link>
                  : {standing(entry)}
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={() => setLeft(null)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

/** "Invite" and the dialog it opens: an email address and a role. */
export function InviteTeamDialog() {
  const [open, setOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<PlatformRole>("SUPPORT");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) return;
    setEmail("");
    setRole("SUPPORT");
    setError(null);
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await inviteTeamMemberAction(email, role);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("Invitation sent.");
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus aria-hidden />
          Invite
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to the team</DialogTitle>
          <DialogDescription>
            They get an email with a link to join, which works for 7 days. Inviting an address
            again replaces its link.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="space-y-4">
          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="team-email">Email</Label>
            <Input
              id="team-email"
              type="email"
              required
              autoFocus
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="team-role">Role</Label>
            <RoleSelect id="team-role" value={role} onChange={setRole} />
          </div>

          <DialogFooter showCloseButton>
            <Button type="submit" disabled={pending}>
              {pending ? "Sending" : "Send invitation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
