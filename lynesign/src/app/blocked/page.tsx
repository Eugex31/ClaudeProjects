import { redirect } from "next/navigation";

import {
  requireUser,
  resolveActiveOrg,
  listActiveOrgs,
  supportOrgId,
} from "@/lib/auth/context";
import { getAccessState } from "@/lib/access";
import { UnauthorizedError, NotFoundError } from "@/lib/errors";
import { signOutAction } from "@/app/(auth)/actions";
import { OrgSwitcher } from "@/components/app/org-switcher";
import { Button } from "@/components/ui/button";

/**
 * Where a suspended organization, or one whose trial has ended, lands. It sits
 * outside the `(app)` group so that `requireOrg`'s redirect here cannot loop,
 * and it leaves by the same rule that sent the request: anyone who is not
 * blocked, including a support visit, goes to the dashboard.
 */
export default async function BlockedPage() {
  let user: Awaited<ReturnType<typeof requireUser>>;
  let organizationId: string;
  try {
    user = await requireUser();
    ({ organizationId } = await resolveActiveOrg(user.id));
  } catch (e) {
    if (e instanceof UnauthorizedError) redirect("/login");
    if (e instanceof NotFoundError) redirect("/");
    throw e;
  }

  const state = (await supportOrgId(user)) ? "active" : await getAccessState(organizationId);
  if (state === "active") redirect("/dashboard");

  const orgs = await listActiveOrgs(user.id);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-md border border-hairline bg-surface p-6 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="LyneSign" width={600} height={478} className="h-36 w-auto" />
        <h1 className="text-lg font-semibold text-ink">
          {state === "suspended" ? "This account is suspended." : "Your free trial has ended."}
        </h1>
        <p className="text-sm text-body">Contact LyneSign to continue. Your data is kept.</p>
        {orgs.length > 1 ? <OrgSwitcher orgs={orgs} activeOrgId={organizationId} /> : null}
        <form action={signOutAction}>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
      </div>
    </main>
  );
}
