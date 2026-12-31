import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { test, expect, type Page } from "@playwright/test";

import { hashPassword } from "@/lib/auth/password";
import { prisma } from "@/lib/db/root";
import { resetDb, seedPlans } from "../helpers/db";
import {
  expectImageFromTheCard,
  freePort,
  seedImagePlaylist,
  startAgent,
} from "../helpers/player";

/**
 * A Pi LyneSign owns, from license code to retirement, with the built player and
 * the admin each in their own browser:
 *
 *   an Owner makes a license code -> the player is set up with it and waits
 *   -> Admin lists the Pi -> the Owner gives it a new screen -> it plays that
 *   screen's playlist -> the Owner retires it -> it stops and asks for a new code.
 */

const SERIAL = "E2E-FLEET-0001";
const CUSTOMER = "Fleet Co";
const LOCATION = "Front Desk";
const SCREEN = "Lobby Screen";
/** The player asks once a minute, so a change in Admin can take that long to arrive. */
const NEXT_CHECK_IN_MS = 90_000;

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

test("a Pi is enrolled, given a screen, plays it and is retired", async ({
  page: player,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);

  const { organizationId, playlistId } = await seedImagePlaylist(CUSTOMER);
  await prisma.location.create({
    data: { organizationId, name: LOCATION, timeZone: "America/Chicago" },
  });
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signInAsOwner(admin);

  const dataDir = await mkdtemp(path.join(tmpdir(), "lynesign-fleet-"));
  const helperDir = await mkdtemp(path.join(tmpdir(), "lynesign-fleet-helper-"));
  const port = await freePort();
  const agent = await startAgent(dataDir, port, {
    LYNESIGN_PLAYER_SERIAL: SERIAL,
    LYNESIGN_PLAYER_HELPER: helperDir,
  });

  try {
    // --- The Owner makes a license code -----------------------------------
    await admin.goto("/admin/devices");
    await admin.getByRole("button", { name: "New license code" }).click();
    const codeDialog = admin.getByRole("dialog");
    await codeDialog.getByRole("button", { name: "Create code" }).click();
    const shown = codeDialog.getByText(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
    await expect(shown).toBeVisible();
    const code = await shown.innerText();
    await codeDialog.getByRole("button", { name: "Done" }).click();

    // --- The player is set up with it --------------------------------------
    await player.goto(`http://127.0.0.1:${port}/`);
    await player.getByLabel("Server address").fill(baseURL!);
    await player.getByLabel("License code or screen pairing code").fill(code);
    await player.getByRole("button", { name: "Pair" }).click();
    await expect(player.getByText("Waiting to be set up")).toBeVisible({ timeout: 30_000 });
    await expect(player.getByText(`Serial number: ${SERIAL}`)).toBeVisible();

    // --- The Pi appears -----------------------------------------------------
    await admin.goto("/admin/devices");
    await admin.getByRole("link", { name: SERIAL }).click();
    await admin.waitForURL("**/admin/devices/*");
    await expect(admin.getByText("No screen. This Pi is in stock.")).toBeVisible();

    // --- It is assigned a new screen ----------------------------------------
    await admin.getByRole("button", { name: "Assign", exact: true }).click();
    const assign = admin.getByRole("dialog");
    await choose(admin, "Customer", CUSTOMER);
    await choose(admin, "Location", LOCATION);
    await choose(admin, "Screen", "New screen");
    await assign.getByLabel("Screen name").fill(SCREEN);
    await assign.getByRole("button", { name: "Assign screen" }).click();
    await expect(assign).toBeHidden();
    await expect(admin.getByText(SCREEN, { exact: true })).toBeVisible();

    // The customer gives the new screen something to play.
    await prisma.screen.updateMany({
      where: { organizationId, name: SCREEN },
      data: { playlistId },
    });
    await expectImageFromTheCard(player, NEXT_CHECK_IN_MS);
    await admin.reload();
    await expect(admin.getByText("Online", { exact: true })).toBeVisible();

    // --- It is retired and stops --------------------------------------------
    await admin.getByRole("button", { name: "Retire", exact: true }).click();
    await admin.getByRole("dialog").getByRole("button", { name: "Retire Pi" }).click();
    await expect(admin.getByText("No screen. This Pi is retired.")).toBeVisible();

    // The screen ends at its next sync, and the key at the next check-in.
    await expect(player.locator("img")).toHaveCount(0, { timeout: NEXT_CHECK_IN_MS });
    await expect(player.getByText("LyneSign no longer accepts this player.")).toBeVisible({
      timeout: NEXT_CHECK_IN_MS,
    });
    await expect(player.getByLabel("License code")).toBeVisible();
    await expect.poll(() => existsSync(path.join(dataDir, "content.json"))).toBe(false);
  } finally {
    await agent.stop();
    await adminContext.close();
    await rm(dataDir, { recursive: true, force: true });
    await rm(helperDir, { recursive: true, force: true });
  }
});

/** One of LyneSign's own Owners, signed in, on /admin. */
async function signInAsOwner(page: Page): Promise<void> {
  const email = `owner-${Date.now()}@example.com`;
  const password = randomUUID();
  await prisma.user.create({
    data: {
      email,
      name: "Fleet Owner",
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

async function choose(page: Page, field: string, option: string): Promise<void> {
  await page.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
