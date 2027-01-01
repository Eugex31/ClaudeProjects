import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import { hashPassword } from "@/lib/auth/password";
import { prisma } from "@/lib/db/root";
import { storage } from "@/lib/storage";
import { resetDb, seedPlans } from "../helpers/db";
import {
  expectImageFromTheCard,
  freePort,
  seedImagePlaylist,
  startAgent,
} from "../helpers/player";

/**
 * A network campaign, from its upload to its count, with the real player program
 * and its page: the Owner adds it, a customer's screen with no weather downloads
 * it and shows it between its content, the Owner sees that counted and exports
 * it, then switches the campaign off and deletes it, keeping the count.
 */

const SAMPLE_PNG = path.join(__dirname, "../fixtures/sample.png");
const PAIRING_CODE = "E2ENETW1";

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

// The bucket is shared with the dev app, so the file stored here is removed.
test.afterAll(async () => {
  for (const { mediaKey } of await prisma.networkCampaign.findMany()) {
    await storage.deleteObject(mediaKey);
  }
});

test("a network campaign is shown on a screen, counted, exported and deleted", async ({
  page: owner,
  context,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const { organization } = await seedScreen();

  // --- The Owner adds a campaign with a picture -----------------------------
  await signInAsOwner(owner);
  await owner.getByRole("link", { name: "Network campaigns" }).click();
  await owner.getByRole("button", { name: "Add campaign" }).click();
  const dialog = owner.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Vote");
  await dialog.getByLabel("Advertiser").fill("Friends of Pat");
  await dialog.getByLabel("Picture or video").setInputFiles(SAMPLE_PNG);
  await dialog.getByLabel("First day").fill(dayFromToday(-2));
  await dialog.getByLabel("Last day").fill(dayFromToday(30));
  await dialog.getByLabel("Show every (minutes)").fill("1");
  await dialog.getByRole("button", { name: "Save campaign" }).click();
  await expect(dialog).toHaveCount(0);
  const row = owner.getByRole("row").filter({ hasText: "Friends of Pat" });
  await expect(row.getByRole("cell", { name: "0", exact: true })).toBeVisible();
  await expect(row.getByRole("img", { name: "Vote preview" })).toBeVisible();
  await expect(row.getByText("Every 1 min")).toBeVisible();
  const { id, mediaId, mediaKey } = await prisma.networkCampaign.findFirstOrThrow();

  // --- The player pairs and shows the ad between its content ----------------
  const dataDir = await mkdtemp(path.join(tmpdir(), "lynesign-player-"));
  const port = await freePort();
  const agent = await startAgent(dataDir, port);
  const screenPage = await context.newPage();
  try {
    await screenPage.goto(`http://127.0.0.1:${port}/`);
    await screenPage.getByLabel("Server address").fill(baseURL!);
    await screenPage.getByLabel("License code or screen pairing code").fill(PAIRING_CODE);
    await screenPage.getByRole("button", { name: "Pair" }).click();
    await expectImageFromTheCard(screenPage);

    const ad = screenPage.locator("[data-ad] img");
    await expect(ad).toBeVisible({ timeout: 100_000 });
    expect(await ad.getAttribute("src")).toBe(`/media/${mediaId}`);
    const onCard = await readFile(path.join(dataDir, "media", mediaId));
    expect(onCard.equals(await readFile(SAMPLE_PNG))).toBe(true);
    await expect(ad).toHaveCount(0, { timeout: 15_000 });

    // A player just paired first sends its records a minute after it started.
    await expect
      .poll(() => prisma.networkPlay.count({ where: { campaignId: id } }), { timeout: 90_000 })
      .toBe(1);
  } finally {
    await screenPage.close();
    await agent.stop();
    await rm(dataDir, { recursive: true, force: true });
  }

  // --- The Owner sees it counted and exports it -----------------------------
  await owner.reload();
  await expect(row.getByRole("cell", { name: "1", exact: true })).toBeVisible();
  await owner.getByLabel("Campaign").selectOption({ label: "Vote (Friends of Pat)" });
  const downloading = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Export plays" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain(`,Vote,Friends of Pat,${organization},Player Location,Player Screen,1,0.1`);
  expect(csv).toContain("Total,Vote,Friends of Pat,,,,1,0.1");

  // --- Switches it off, then deletes it -------------------------------------
  await owner.getByRole("button", { name: "Switch off Vote" }).click();
  await expect(owner.getByRole("button", { name: "Switch on Vote" })).toBeVisible();
  await owner.getByRole("button", { name: "Delete Vote" }).click();
  await owner.getByRole("button", { name: "Delete campaign" }).click();
  await expect(owner.getByText("No network campaigns yet.")).toBeVisible();
  expect(await storage.headObject(mediaKey)).toBeNull();

  // Its showing is still reported, under its name.
  const again = owner.waitForEvent("download");
  await owner.getByRole("button", { name: "Export plays" }).click();
  expect(await readFile(await (await again).path(), "utf8")).toContain(",Vote,Friends of Pat,");
});

/** A date `days` from today, as a date field takes it. */
function dayFromToday(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function signInAsOwner(page: Page): Promise<void> {
  const email = `owner-${Date.now()}@example.com`;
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
 * A customer's screen that checks in every 2 seconds and plays one image, with a
 * break a minute, the shortest there is, lasting 5 seconds.
 */
async function seedScreen(): Promise<{ organization: string }> {
  await prisma.breakSettings.upsert({
    where: { id: "platform" },
    create: { id: "platform", everyMinutes: 1, seconds: 5 },
    update: { everyMinutes: 1, seconds: 5 },
  });
  const { organizationId, playlistId } = await seedImagePlaylist("Network Co");
  const location = await prisma.location.create({
    data: { organizationId, name: "Player Location" },
  });
  await prisma.screen.create({
    data: {
      organizationId,
      locationId: location.id,
      name: "Player Screen",
      status: "UNPAIRED",
      pairingCode: PAIRING_CODE,
      pollIntervalSeconds: 2,
      playlistId,
    },
  });
  const { name } = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
  return { organization: name };
}
