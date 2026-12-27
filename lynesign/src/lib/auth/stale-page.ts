/**
 * A support visit and the active organization are each one cookie for the whole
 * browser, so a tab left open can outlive them. A server action that creates
 * something without naming an existing row of the organization would then create
 * it in another customer's account. Such an action is told which organization its
 * page was drawn for and refuses a mismatch. That id is only ever compared,
 * never used to choose the organization.
 */

/** The refusal for a page drawn for another organization, else null. */
export function stalePage(
  ctx: { organizationId: string },
  pageOrganizationId: string,
): { error: string } | null {
  if (pageOrganizationId === ctx.organizationId) return null;
  return { error: "This page was opened for another organization. Reload it and try again." };
}
