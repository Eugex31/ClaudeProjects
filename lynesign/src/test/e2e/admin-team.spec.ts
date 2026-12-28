import { randomUUID } from "node:crypto";

import { test, expect, type Page } from "@playwright/test";

import { hashPassword } from "@/lib/auth/password";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "../helpers/db";

/**
 * The admin team journey:
 *
 *   the Owner invites a Support person and copies the link -> it is accepted in
 *   the same browser, which signs the Owner out and the new person in
 *   -> Support opens a customer's account, adds web content, and is offered
 *   neither user management nor suspension, and no Team page
 *   -> the Owner, in another browser, removes them, sees who they had invited into
 *   the customer's account, and can open that list again -> their next click lands
 *   on /login.
 */

const WEB_CONTENT = "Support fix";

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

test("invite a Support person, let them fix content, then remove them", async ({
  page,
  context,
  browser,
}) => {
  const stamp = Date.now();
  const orgName = `Initech ${stamp}`;
  const ownerEmail = `owner-${stamp}@example.com`;
  const ownerPassword = randomUUID();
  const supportEmail = `support-${stamp}@example.com`;

  await prisma.user.create({
    data: {
      email: ownerEmail,
      name: "Platform Owner",
      platformRole: "OWNER",
      hashedPassword: await hashPassword(ownerPassword),
      emailVerified: new Date(),
    },
  });
  const organization = await seedCustomer(orgName, stamp);

  // --- The Owner invites Support ----------------------------------------------
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, ownerEmail, ownerPassword);
  await page.getByRole("link", { name: "Team", exact: true }).click();
  await page.waitForURL("**/admin/team");

  await page.getByRole("button", { name: "Invite", exact: true }).click();
  const invite = page.getByRole("dialog");
  await invite.getByLabel("Email", { exact: true }).fill(supportEmail);
  await expect(invite.getByRole("combobox", { name: "Role" })).toHaveText("Support");
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await expect(invite).toHaveCount(0);

  await page.getByRole("button", { name: `Copy link for ${supportEmail}` }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/team-invite/");

  // --- They accept it in the same browser -------------------------------------
  await page.goto(link);
  await page.getByLabel("Name", { exact: true }).fill("Sam Support");
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByRole("button", { name: "Join the team" }).click();
  await page.waitForURL("**/admin");

  await page.getByRole("button", { name: "Account menu" }).click();
  await expect(page.getByRole("menu")).toContainText(supportEmail);
  await page.keyboard.press("Escape");

  // Support has no Team page.
  await expect(page.getByRole("link", { name: "Team", exact: true })).toHaveCount(0);
  expect((await page.goto("/admin/team"))?.status()).toBe(404);

  // --- They open the customer's account ---------------------------------------
  await page.goto(`/admin/organizations/${organization.id}`);
  await expect(page.getByRole("button", { name: "Open", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Suspend" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForURL("**/dashboard");
  const banner = page.getByText(`You are in ${orgName} as LyneSign Support.`);
  await expect(banner).toBeVisible();

  await page.goto("/users");
  await expect(page.getByRole("cell", { name: `customer-${stamp}@example.com` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite member" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);

  await page.goto("/media");
  await page.getByRole("button", { name: "Add web content" }).click();
  const add = page.getByRole("dialog");
  await add.getByLabel("Name", { exact: true }).fill(WEB_CONTENT);
  await add.getByLabel("URL", { exact: true }).fill("https://example.com/fix");
  await add.getByRole("button", { name: "Add web content" }).click();
  await expect(page.getByText(WEB_CONTENT)).toBeVisible();
  await expect(banner).toBeVisible();

  // --- The Owner removes them -------------------------------------------------
  // An invitation sent in their name, as a Manager's visit could have left one.
  const privateEmail = `private-${stamp}@example.com`;
  const sam = await prisma.user.findUniqueOrThrow({ where: { email: supportEmail } });
  await prisma.invitation.create({
    data: {
      organizationId: organization.id,
      email: privateEmail,
      role: "ADMIN",
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      invitedByUserId: sam.id,
    },
  });
  await prisma.auditLog.create({
    data: {
      organizationId: organization.id,
      actorType: "USER",
      actorId: sam.id,
      action: "member.invite",
      targetType: "Invitation",
      metadata: { email: privateEmail, role: "ADMIN" },
    },
  });

  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, ownerEmail, ownerPassword);
  await owner.goto("/admin/team");
  await owner.getByRole("button", { name: "Remove Sam Support" }).click();
  const confirm = owner.getByRole("dialog");
  await expect(confirm).toContainText("signed out at once");
  await confirm.getByRole("button", { name: "Remove member" }).click();
  const sent = owner.getByRole("dialog");
  await expect(sent.getByRole("listitem")).toHaveText(`${privateEmail}, ${orgName}: no access`);
  await sent.getByRole("button", { name: "Done" }).click();
  await expect(owner.getByRole("button", { name: "Remove Sam Support" })).toHaveCount(0);

  // Still there after a reload, under Removed.
  await owner.reload();
  await owner.getByRole("button", { name: "Customer invitations sent by Sam Support" }).click();
  await expect(owner.getByRole("dialog").getByRole("listitem")).toContainText(privateEmail);
  await ownerContext.close();

  // --- Their next click lands on /login ---------------------------------------
  await page.getByRole("link", { name: "Playlists", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  const added = await prisma.mediaAsset.findMany({ where: { organizationId: organization.id } });
  expect(added.map((asset) => asset.name)).toEqual([WEB_CONTENT]);
});

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/admin");
}

/** A customer's organization on trial, with its owner. */
async function seedCustomer(name: string, stamp: number) {
  const organization = await prisma.organization.create({
    data: { name, slug: `initech-${stamp}` },
  });
  const customer = await prisma.user.create({
    data: { email: `customer-${stamp}@example.com`, name: "Casey Customer" },
  });
  await prisma.membership.create({
    data: { userId: customer.id, organizationId: organization.id, role: "OWNER" },
  });
  await prisma.subscription.create({
    data: {
      organizationId: organization.id,
      planKey: "TRIAL",
      status: "TRIALING",
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    },
  });
  return organization;
}
