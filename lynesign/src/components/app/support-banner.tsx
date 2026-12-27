"use client";

import * as React from "react";

import { leaveOrganizationAction, visitedOrganizationAction } from "@/app/admin/actions";
import { Button } from "@/components/ui/button";

/**
 * Reloads the page once the open visit is no longer the one it was drawn for:
 * the organization its banner names, or none when null. The visit is one cookie
 * for the whole browser, so a tab left on one customer would otherwise save into
 * whichever was opened after it.
 */
function useReloadOnAnotherVisit(organizationId: string | null) {
  React.useEffect(() => {
    async function check() {
      if (document.visibilityState !== "visible") return;
      try {
        if ((await visitedOrganizationAction()) === organizationId) return;
      } catch (error) {
        // A refusal from the server carries a digest, and means the visit is over
        // for this user. Without one the server was not reached, so nothing is known.
        if (!(error as { digest?: string }).digest) return;
      }
      window.location.reload();
    }

    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [organizationId]);
}

/**
 * For a platform admin's pages with no banner: a tab left on their own organization
 * would act in a customer's account once a visit is opened elsewhere.
 */
export function SupportVisitWatch() {
  useReloadOnAnotherVisit(null);
  return null;
}

/** Shown on every page while the platform admin is inside a customer's account. */
export function SupportBanner({
  organizationId,
  organizationName,
  roleLabel,
}: {
  organizationId: string;
  organizationName: string;
  /** The admin role the visit acts under. */
  roleLabel: string;
}) {
  useReloadOnAnotherVisit(organizationId);

  return (
    <div className="flex flex-wrap items-center justify-center gap-3 bg-navy px-4 py-2 text-sm text-white">
      <p>{`You are in ${organizationName} as LyneSign ${roleLabel}.`}</p>
      <form action={leaveOrganizationAction}>
        <Button type="submit" variant="outline" size="sm">
          Leave
        </Button>
      </form>
    </div>
  );
}
