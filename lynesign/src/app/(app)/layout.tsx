import { redirect } from "next/navigation";

import { requireOrg, listActiveOrgs } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { UnauthorizedError, NotFoundError } from "@/lib/errors";
import { visibleNav } from "@/lib/nav";
import { AppShell } from "@/components/app/app-shell";
import { PageOrganizationProvider } from "@/components/app/page-organization";
import { SupportBanner, SupportVisitWatch } from "@/components/app/support-banner";

/**
 * Frame for every authenticated `(app)` route. Resolves the request's user and
 * active organization; an unauthenticated request goes to `/login`, and a user
 * with no membership goes to onboarding. Any other error propagates, including
 * the redirects `requireOrg` throws: to `/blocked`, and to `/admin` for a super
 * admin with nowhere else to be. On success it loads the user's organizations
 * for the switcher and renders the shell once, with a banner during a support
 * visit. The organization drawn here is what the page's forms send back.
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let ctx: Awaited<ReturnType<typeof requireOrg>>;
  try {
    ctx = await requireOrg();
  } catch (e) {
    if (e instanceof UnauthorizedError) redirect("/login");
    if (e instanceof NotFoundError) redirect("/register?onboard=1");
    throw e;
  }

  let orgs = await listActiveOrgs(ctx.user.id);
  // The admin is not a member of the organization they visit, so it is added here.
  const visited = ctx.supportVisit
    ? await prisma.organization.findUniqueOrThrow({
        where: { id: ctx.organizationId },
        select: { id: true, name: true },
      })
    : null;
  if (visited) orgs = [visited, ...orgs.filter((org) => org.id !== visited.id)];

  return (
    // Keyed, so a refresh that draws another organization drops the forms left open.
    <PageOrganizationProvider key={ctx.organizationId} organizationId={ctx.organizationId}>
      {ctx.user.isSuperAdmin && !visited ? <SupportVisitWatch /> : null}
      <AppShell
        nav={visibleNav(ctx.actor)}
        orgs={orgs}
        activeOrgId={ctx.organizationId}
        user={{ email: ctx.user.email }}
        banner={
          visited ? (
            <SupportBanner organizationId={visited.id} organizationName={visited.name} />
          ) : null
        }
      >
        {children}
      </AppShell>
    </PageOrganizationProvider>
  );
}
