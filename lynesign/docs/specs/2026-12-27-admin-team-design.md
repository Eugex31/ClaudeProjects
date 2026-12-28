# LyneSign: admin team and permissions

Date: 2026-12-27
Status: approved 2026-12-27

## Why

The platform admin area has one kind of admin, who can do everything, and that
account can only be created in the database. The platform owner wants teammates
to do admin work, each limited to what their role allows.

## Goals

- The owner invites a teammate by email and gives them a role.
- Each role can do exactly what the table below says, no more.
- The owner can change a teammate's role and remove them.
- Who did what stays on record.

## Not in this version

- Permissions ticked per person, or roles the owner defines.
- A screen to read the admin team's own log.
- Two-step sign in.
- Changes to what customers' own roles can do.

## Would count as failure

- Anyone doing something their role does not allow, including by calling an
  action directly.
- A removed person keeping any access.
- The platform ending up with no Owner.
- A customer seeing the name of a LyneSign team member.

## Roles and permissions

| Permission | Owner | Manager | Support |
|---|---|---|---|
| See all organizations | Yes | Yes | Yes |
| Open a customer's account | Yes | Yes | Yes |
| Manage content in that account | Yes | Yes | Yes |
| Manage its users and settings | Yes | Yes | No |
| Extend a trial | Yes | Yes | Yes |
| Change a plan | Yes | Yes | No |
| Suspend and reactivate | Yes | Yes | No |
| Make an account free | Yes | No | No |
| Manage the admin team | Yes | No | No |

**Manage content** covers media, playlists, canvases, campaigns, schedules and
what each screen plays, including deleting.

Only the Owner can turn free on or off, edit its reason, or change the plan of a
free account.

A Manager or Support person can extend a trial to at most 30 days from today, so
that extending never amounts to making an account free. The Owner has no limit.

### Inside a customer's account

An open account uses the customer's own role rules:

| Admin role | Acts as the customer's |
|---|---|
| Owner | Owner |
| Manager | Admin |
| Support | Manager |

So a Manager cannot grant the customer's owner role, delete the organization or
manage its billing, and Support cannot manage users or settings or delete
locations. The admin role gives nothing outside an open account. All three can
open a blocked account, as the super admin does today.

## The admin team

A new page, `/admin/team`, for the Owner only. Everyone else gets "not found".

- It lists the team (name, email, role, joined) and open invitations.
- **Invite:** email and role. The link goes by email and is also shown so the
  Owner can copy it. It expires after 7 days. Inviting the same email again
  replaces the link. An invitation can be cancelled.
- **Accept:** the person sets a name and password and lands on `/admin`.
- **Change role:** takes effect on their next click.
- **Remove:** signs them out at once and they cannot sign in again. Inviting
  them again restores them. Customer invitations they sent that are still open
  are cancelled, and the Owner can see every address they invited, directly or
  through an invited account, and the access it has now. Removing a member from
  a customer's account cancels the invitations that member had open.
- The last Owner cannot be removed or demoted, and nobody can remove themselves.

Admin accounts are separate from customer accounts, both ways:

- an email that already has a customer account cannot be invited to the team;
- a team member's email, present or removed, cannot be invited into a customer's
  account, neither when the invitation is sent nor when it is accepted.

The development seed creates its Owner account again only when the platform has
no active Owner, so running it never restores a removed or demoted person.

## Pages and actions

The admin pages show only the controls the signed-in role can use. The server
checks the role on every action whatever the page shows. The support banner
names the role in use.

## Record

Account changes and visits are logged as today, under the person who did them.
Invite, cancel, accept, role change and removal are logged as platform entries,
attached to no organization. In a customer's recent activity every team member,
present or removed, reads as "LyneSign support".

## Data

- The super admin flag becomes an admin role (Owner, Manager or Support), so the
  two can never disagree. Existing super admins become Owners.
- A removed person keeps their record, marked as removed, so history still
  resolves.
- Admin invitations are kept apart from customer invitations, which belong to an
  organization.

## Approaches considered

1. **Three fixed roles (chosen).** Easy to see who can do what, and small enough
   to test every cell of the table.
2. **Permissions ticked per person.** More flexible, but harder to read and many
   more combinations to test.
3. **Full admin and read-only.** Simplest, but support could not help with
   content without also being able to suspend and change plans.

## Proof it works

Automated tests for:

- every role against every row of the table, through the actions themselves;
- the customer role each admin role acts as, inside an open account;
- invite, accept, expiry, cancel and re-invite;
- removal ending access immediately, and the last Owner rule;
- removed members still reading as "LyneSign support".

Then in the browser: invite a Support person, accept, and confirm they can fix a
customer's content but cannot suspend the account.

## Left to the builder

Table layout, wording of buttons and messages, how the permission table is
expressed in code, and how the current super admin checks are migrated.
