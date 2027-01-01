import { randomUUID } from "node:crypto";
import path from "node:path";

import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { format, parseISO } from "date-fns";

import { hashPassword } from "@/lib/auth/password";
import type { BreakPlan } from "@/lib/breaks/types";
import { prisma } from "@/lib/db/root";
import { zonedNow } from "@/lib/player/schedule";
import { storage } from "@/lib/storage";
import { seedForecast, winterHaven } from "../helpers/breaks";
import { resetDb, seedPlans } from "../helpers/db";

/**
 * Breaks, from the sponsor to its count, with the Owner and the customer each in
 * their own browser:
 *
 *   the Owner adds a sponsor with a banner -> a screen in Winter Haven syncs and is
 *   sent the weather with that sponsor -> it reports the break it showed -> the
 *   Owner sees it counted -> the customer switches the screen's breaks off -> the
 *   next sync carries none.
 *
 * The weather service is never asked: its forecast is seeded as just fetched.
 * The player is stood in for by the requests it makes.
 */

const SAMPLE_PNG = path.join(__dirname, "../fixtures/sample.png");
const PAIRING_CODE = "E2EBRKS1";
const SCREEN_NAME = "Lobby Screen";
const SPONSOR_NAME = "Acme Coffee";
const TIME_ZONE = "America/New_York";

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

// The bucket is shared with the dev app, so the banner stored here is removed.
test.afterAll(async () => {
  for (const { logoKey } of await prisma.sponsor.findMany()) await storage.deleteObject(logoKey);
});

test("a sponsor is shown, counted, and gone once breaks are switched off", async ({
  page: owner,
  browser,
  request,
}) => {
  const stamp = Date.now();
  const customerContext = await browser.newContext();
  const customer = await customerContext.newPage();
  const email = `customer-${stamp}@example.com`;
  await register(customer, email, `Initech ${stamp}`);
  const { organizationId } = await prisma.membership.findFirstOrThrow({
    where: { user: { email } },
  });
  const { screenId, deviceToken } = await seedScreenInWinterHaven(organizationId, request);

  // --- The Owner adds a sponsor with a banner -------------------------------
  await signInAsOwner(owner, `owner-${stamp}@example.com`);
  await owner.goto("/admin/breaks");
  await owner.getByRole("button", { name: "Add sponsor" }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(SPONSOR_NAME);
  await dialog.getByLabel("Banner").setInputFiles(SAMPLE_PNG);
  await dialog.getByLabel("First day").fill(dayFromToday(-2));
  await dialog.getByLabel("Last day").fill(dayFromToday(30));
  await dialog.getByRole("button", { name: "Save sponsor" }).click();
  await expect(dialog).toHaveCount(0);
  const row = owner.getByRole("row").filter({ hasText: SPONSOR_NAME });
  await expect(row.getByRole("cell", { name: "0", exact: true })).toBeVisible();

  // --- The screen syncs and is sent the break -------------------------------
  const plan = await fetchBreaks(request, deviceToken);
  expect(plan).toMatchObject({
    card: { place: "Winter Haven" },
    sponsors: [{ name: SPONSOR_NAME, video: false }],
  });
  const sponsor = plan!.sponsors[0];
  expect((await request.get(sponsor.logo.url)).status()).toBe(200);

  // --- It reports the break it showed ---------------------------------------
  const airedAt = new Date();
  const report = await request.post("/api/player/events", {
    headers: { authorization: `Bearer ${deviceToken}` },
    data: {
      events: [
        {
          id: randomUUID(),
          screenId,
          source: "break",
          sponsorId: sponsor.id,
          airedAt: airedAt.toISOString(),
          durationSeconds: plan!.seconds,
        },
      ],
    },
  });
  expect(await report.json()).toEqual({ accepted: 1, duplicates: 0, dropped: 0 });

  // --- The Owner sees it counted --------------------------------------------
  await owner.reload();
  await row.getByText("1", { exact: true }).click();
  const day = format(parseISO(zonedNow(airedAt, TIME_ZONE).date), "d MMM yyyy");
  await expect(row.getByRole("listitem")).toHaveText([`${day}: 1`]);

  // --- The customer switches the screen's breaks off ------------------------
  await customer.goto("/screens");
  await customer.getByRole("link", { name: SCREEN_NAME, exact: true }).click();
  await customer.getByRole("button", { name: `Turn weather breaks off for ${SCREEN_NAME}` }).click();
  await expect(
    customer.getByRole("button", { name: `Turn weather breaks on for ${SCREEN_NAME}` }),
  ).toBeVisible();

  expect(await fetchBreaks(request, deviceToken)).toBeNull();
  await customerContext.close();
});

/** A date `days` from today, as a date field takes it. */
function dayFromToday(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function register(page: Page, email: string, orgName: string): Promise<void> {
  await page.goto("/register");
  await page.getByLabel("Name", { exact: true }).fill("Customer One");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByLabel("Organization name", { exact: true }).fill(orgName);
  await page.getByRole("button", { name: /create account/i }).click();
  await page.waitForURL("**/dashboard");
}

async function signInAsOwner(page: Page, email: string): Promise<void> {
  const password = randomUUID();
  await prisma.user.create({
    data: {
      email,
      name: "Platform Owner",
      platformRole: "OWNER",
      hashedPassword: await hashPassword(password),
      emailVerified: new Date(),
    },
  });
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/admin");
}

/**
 * A screen in Winter Haven, FL, playing a one page playlist and paired as a
 * player would be, with a forecast just fetched for it.
 */
async function seedScreenInWinterHaven(
  organizationId: string,
  request: APIRequestContext,
): Promise<{ screenId: string; deviceToken: string }> {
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
  const location = await winterHaven(organizationId);
  await seedForecast(new Date(), TIME_ZONE);
  const screen = await prisma.screen.create({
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
  const { deviceToken } = (await response.json()) as { deviceToken: string };
  return { screenId: screen.id, deviceToken };
}

/** The breaks the screen is sent with its content. */
async function fetchBreaks(
  request: APIRequestContext,
  deviceToken: string,
): Promise<BreakPlan | null> {
  const response = await request.get("/api/player/sync", {
    headers: { authorization: `Bearer ${deviceToken}` },
  });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { breaks: BreakPlan | null }).breaks;
}
