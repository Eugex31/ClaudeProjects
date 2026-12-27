"use client";

import * as React from "react";

const PageOrganization = React.createContext<string | null>(null);

/**
 * The organization the `(app)` frame was drawn for. Forms that create something
 * send it with their action, which refuses a mismatch
 * (`src/lib/auth/stale-page.ts`). It is set where the support banner is, so a
 * form never writes into an account other than the one the banner names.
 */
export function PageOrganizationProvider({
  organizationId,
  children,
}: {
  organizationId: string;
  children: React.ReactNode;
}) {
  return <PageOrganization.Provider value={organizationId}>{children}</PageOrganization.Provider>;
}

export function usePageOrganizationId(): string {
  const organizationId = React.useContext(PageOrganization);
  if (organizationId === null) {
    throw new Error("usePageOrganizationId needs a PageOrganizationProvider.");
  }
  return organizationId;
}
