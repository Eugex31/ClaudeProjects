import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

import { hashPassword } from "@/lib/auth/password";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "../helpers/db";

/**
 * The platform admin journey, with the customer and the admin each in their own
 * browser:
 *
 *   a customer registers and pairs a screen -> /admin does not exist for them
 *   -> the admin suspends the account: the screen gets no content and the
 *   customer is blocked -> reactivates it: content returns
 *   -> makes it free on Growth: the customer's Billing page says so, not why
 *   -> opens the account as support, sees its screen, leaves
 *   -> the customer's recent activity names LyneSign support.
 */

const PAIRING_CODE = "E2EADMN1";
const SCREEN_NAME = "Reception Screen";
const FREE_REASON = "Registered non-profit";

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

test("suspend, reactivate, free and open a customer's account", async ({
  page: customer,
  browser,
  request,
}) => {
  const stamp = Date.now();
  const email = `customer-${stamp}@example.com`;
  const orgName = `Globex ${stamp}`;

  await register(customer, email, orgName);
  const { organizationId } = await prisma.membership.findFirstOrThrow({
    where: { user: { email } },
  });
  const deviceToken = await seedPairedScreen(organizationId, request);
  const syncSource = () => fetchSyncSource(request, deviceToken);
  expect(await syncSource()).toBe("playlist");

  // --- The admin area does not exist for a customer -------------------------
  expect((await customer.goto("/admin"))?.status()).toBe(404);

  // --- The admin signs in and sees the organization --------------------------
  const adminEmail = `admin-${stamp}@example.com`;
  const adminPassword = randomUUID();
  await prisma.user.create({
    data: {
      email: adminEmail,
      name: "Platform Admin",
      platformRole: "OWNER",
      hashedPassword: await hashPassword(adminPassword),
      emailVerified: new Date(),
    },
  });
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await admin.goto("/login");
  await admin.getByLabel("Email", { exact: true }).fill(adminEmail);
  await admin.getByLabel("Password", { exact: true }).fill(adminPassword);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await admin.waitForURL("**/admin");

  // --- The admin downloads a report of the columns they choose ---------------
  await admin.goto("/admin/dashboard");
  await admin.getByRole("button", { name: "Export Pis" }).click();
  const exporting = admin.getByRole("dialog");
  await exporting.getByRole("checkbox", { name: "Time zone" }).uncheck();
  const downloading = admin.waitForEvent("download");
  await exporting.getByRole("button", { name: "Download" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain(
    "Pi ID,Status,Organization,Location,Screen,Last heard from,Player version\r\n",
  );
  await expect(exporting).toBeHidden();

  await admin.goto("/admin");
  await admin.getByRole("link", { name: orgName }).click();
  await admin.waitForURL(`**/admin/organizations/${organizationId}`);

  // --- Suspend ----------------------------------------------------------------
  await admin.getByRole("button", { name: "Suspend", exact: true }).click();
  const dialog = admin.getByRole("dialog");
  await expect(dialog).toContainText("1 screen will stop showing content.");
  await dialog.getByRole("button", { name: "Suspend account" }).click();
  await expect(admin.getByRole("button", { name: "Reactivate" })).toBeVisible();

  expect(await syncSource()).toBe("none");
  await customer.goto("/screens");
  await expect(customer).toHaveURL(/\/blocked$/);
  await expect(customer.getByRole("heading", { name: "This account is suspended." })).toBeVisible();

  // --- Reactivate -------------------------------------------------------------
  await admin.getByRole("button", { name: "Reactivate" }).click();
  await expect(admin.getByRole("button", { name: "Suspend", exact: true })).toBeVisible();

  expect(await syncSource()).toBe("playlist");

  // --- Make it free -----------------------------------------------------------
  await admin.getByRole("combobox", { name: "Plan" }).click();
  await admin.getByRole("option", { name: "Growth" }).click();
  await admin.getByRole("checkbox", { name: "Free (100% discount)" }).check();
  await admin.getByLabel("Reason", { exact: true }).fill(FREE_REASON);
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByText("Growth (free)")).toBeVisible();

  await customer.goto("/billing");
  await expect(customer.getByText("Growth, free", { exact: true })).toBeVisible();
  await expect(customer.getByText(FREE_REASON)).toHaveCount(0);

  // --- Open the account, then leave -------------------------------------------
  await admin.getByRole("button", { name: "Open", exact: true }).click();
  await admin.waitForURL("**/dashboard");
  const banner = admin.getByText(`You are in ${orgName} as LyneSign Owner.`);
  await expect(banner).toBeVisible();

  await admin.goto("/screens");
  await expect(admin.getByRole("link", { name: SCREEN_NAME, exact: true })).toBeVisible();
  await expect(banner).toBeVisible();

  await admin.getByRole("button", { name: "Leave" }).click();
  await admin.waitForURL(`**/admin/organizations/${organizationId}`);

  // The visit is over: with no organization of their own, the admin is sent back.
  await admin.goto("/screens");
  await expect(admin).toHaveURL(/\/admin$/);
  await adminContext.close();

  // --- The customer sees who was there ----------------------------------------
  await customer.goto("/dashboard");
  await customer.getByRole("link", { name: "Activity" }).click();
  await expect(customer.getByText("support.open Organization by LyneSign support")).toBeVisible();
  await expect(customer.getByText("support.leave Organization by LyneSign support")).toBeVisible();
});

async function register(page: Page, email: string, orgName: string): Promise<void> {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Customer One");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByLabel("Organization name", { exact: true }).fill(orgName);
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL("**/dashboard");
}

/**
 * A screen playing a one page playlist, paired as a player would be, which gives
 * its device token. A web page item needs no object storage.
 */
async function seedPairedScreen(
  organizationId: string,
  request: APIRequestContext,
): Promise<string> {
  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId,
      kind: "WEB",
      status: "READY",
      name: "Welcome page",
      url: "https://example.com",
    },
  });
  const playlist = await prisma.playlist.create({ data: { organizationId, name: "Front Desk" } });
  await prisma.playlistItem.create({
    data: { organizationId, playlistId: playlist.id, mediaAssetId: asset.id, position: 0 },
  });
  const location = await prisma.location.create({ data: { organizationId, name: "Head Office" } });
  await prisma.screen.create({
    data: {
      organizationId,
      locationId: location.id,
      name: SCREEN_NAME,
      status: "UNPAIRED",
      pairingCode: PAIRING_CODE,
      playlistId: playlist.id,
    },
  });

  const response = await request.post("/api/player/pair", { data: { pairingCode: PAIRING_CODE } });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { deviceToken: string }).deviceToken;
}

/** What the screen is told it is playing from. */
async function fetchSyncSource(request: APIRequestContext, deviceToken: string): Promise<string> {
  const response = await request.get("/api/player/sync", {
    headers: { authorization: `Bearer ${deviceToken}` },
  });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { source: string }).source;
}
