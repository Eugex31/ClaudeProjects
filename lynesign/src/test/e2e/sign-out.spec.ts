import { test, expect } from "@playwright/test";

import { resetDb, seedPlans } from "../helpers/db";

/**
 * Signing out through the account menu, in a real browser. The menu unmounts its
 * content when an item is chosen, so this only proves anything where clicks,
 * focus and form submission behave as they do for a person.
 */

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

test("the account menu signs the user out", async ({ page }) => {
  const stamp = Date.now();

  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Owner One");
  await page.getByLabel("Email", { exact: true }).fill(`signout-${stamp}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery-staple");
  await page.getByLabel("Organization name", { exact: true }).fill(`Sign Out Co ${stamp}`);
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL("**/dashboard");

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/login");

  // The session is gone, not only the page: the app sends them back to sign in.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});
