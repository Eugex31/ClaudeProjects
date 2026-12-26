import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { Prisma } from "@prisma/client";
import { test, expect, type Page } from "@playwright/test";

import { prisma } from "@/lib/db/root";
import { storage, assetStorageKey } from "@/lib/storage";
import { resetDb, seedPlans } from "../helpers/db";

/**
 * The player, end to end: the built program (`player/dist/agent.mjs`, produced
 * by `pretest:e2e`) against a production build of the app, with its page open in
 * a browser.
 *
 *   pair a seeded screen -> its image plays -> the server becomes unreachable
 *   -> the program restarts -> the image still plays, from the card
 *   -> the server returns -> what played offline and what is playing now arrive
 *   -> the device token is revoked -> the pairing form returns.
 *
 * The program reaches the app through a forwarding proxy, which the test can cut.
 */

const AGENT = path.join(__dirname, "../../../player/dist/agent.mjs");
const SAMPLE_PNG = path.join(__dirname, "../fixtures/sample.png");
const PAIRING_CODE = "E2EPLAY1";

test.beforeAll(async () => {
  await resetDb();
  await seedPlans();
});

test("a player pairs, plays through an outage and reports back", async ({ page, baseURL }) => {
  test.setTimeout(150_000);

  const { screenId, assetId } = await seedScreen();
  const dataDir = await mkdtemp(path.join(tmpdir(), "lynesign-player-"));
  const port = await freePort();
  const proxy = await startProxy(Number(new URL(baseURL!).port));
  let agent = await startAgent(dataDir, port);

  try {
    // --- Pair through the proxy ------------------------------------------
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.getByLabel("Server address").fill(proxy.url);
    await page.getByLabel("Pairing code").fill(PAIRING_CODE);
    await page.getByRole("button", { name: "Pair" }).click();
    await expectImageFromTheCard(page);
    await expect.poll(() => existsSync(path.join(dataDir, "content.json"))).toBe(true);

    // --- The server becomes unreachable and the program restarts ---------
    proxy.cut();
    const cutAt = new Date();
    await prisma.screen.update({ where: { id: screenId }, data: { nowPlaying: Prisma.DbNull } });
    await agent.stop();
    agent = await startAgent(dataDir, port);
    await page.reload();
    await expectImageFromTheCard(page);
    await expect.poll(() => queuedSince(dataDir, cutAt), { timeout: 20_000 }).toBeGreaterThan(0);

    // --- The server returns ----------------------------------------------
    const restoredAt = new Date();
    proxy.restore();
    await expect
      .poll(
        () =>
          prisma.playbackEvent.count({
            where: { screenId, mediaAssetId: assetId, airedAt: { gte: cutAt, lt: restoredAt } },
          }),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () => {
          const screen = await prisma.screen.findUnique({ where: { id: screenId } });
          return (screen?.nowPlaying as { source?: string } | null)?.source;
        },
        { timeout: 30_000 },
      )
      .toBe("playlist");

    // --- The device token is revoked --------------------------------------
    await prisma.screen.update({ where: { id: screenId }, data: { deviceTokenHash: null } });
    await expect(page.getByLabel("Server address")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("img")).toHaveCount(0);
  } finally {
    await agent.stop();
    await proxy.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

/** A screen that checks in every 2 seconds and plays one image for 3 seconds. */
async function seedScreen(): Promise<{ screenId: string; assetId: string }> {
  const png = readFileSync(SAMPLE_PNG);
  const org = await prisma.organization.create({
    data: { name: "Player Co", slug: `player-co-${Date.now()}` },
  });
  const organizationId = org.id;

  const asset = await prisma.mediaAsset.create({
    data: {
      organizationId,
      kind: "IMAGE",
      status: "READY",
      name: "Poster",
      mimeType: "image/png",
      width: 1,
      height: 1,
      sizeBytes: BigInt(png.length),
    },
  });
  const storageKey = assetStorageKey(organizationId, asset.id, ".png");
  await storage.putObject(storageKey, png, "image/png");
  await prisma.mediaAsset.update({ where: { id: asset.id }, data: { storageKey } });

  const playlist = await prisma.playlist.create({
    data: { organizationId, name: "Player Loop", defaultImageDurationSeconds: 3 },
  });
  await prisma.playlistItem.create({
    data: { organizationId, playlistId: playlist.id, mediaAssetId: asset.id, position: 0 },
  });

  const location = await prisma.location.create({
    data: { organizationId, name: "Player Location" },
  });
  const screen = await prisma.screen.create({
    data: {
      organizationId,
      locationId: location.id,
      name: "Player Screen",
      status: "UNPAIRED",
      pairingCode: PAIRING_CODE,
      pollIntervalSeconds: 2,
      playlistId: playlist.id,
    },
  });
  return { screenId: screen.id, assetId: asset.id };
}

/** The image is on screen, loaded, and served by the player itself. */
async function expectImageFromTheCard(page: Page): Promise<void> {
  const image = page.locator("img");
  await expect(image).toBeVisible({ timeout: 30_000 });
  await expect(image).toHaveAttribute("src", /^\/media\//, { timeout: 30_000 });
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
}

/** How many play records on the card are dated after a moment. */
async function queuedSince(dataDir: string, since: Date): Promise<number> {
  const dir = path.join(dataDir, "queue");
  const names = await readdir(dir).catch(() => []);
  const texts = await Promise.all(names.map((name) => readFile(path.join(dir, name), "utf8")));
  return texts
    .flatMap((text) => text.split("\n").filter(Boolean))
    .filter((line) => new Date((JSON.parse(line) as { airedAt: string }).airedAt) >= since).length;
}

async function listen(server: Server, port = 0): Promise<number> {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  server.close();
  return port;
}

/** Forwards to the app. While cut, every connection is dropped, as with no network. */
async function startProxy(appPort: number) {
  let cut = false;
  const server = createServer((req, res) => {
    if (cut) return void req.socket.destroy();
    const forward = request(
      { host: "localhost", port: appPort, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      },
    );
    forward.on("error", () => res.destroy());
    req.pipe(forward);
  });
  const port = await listen(server);

  return {
    url: `http://127.0.0.1:${port}`,
    cut() {
      cut = true;
      server.closeAllConnections();
    },
    restore() {
      cut = false;
    },
    close() {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

/** Runs the built player on a data directory and waits until it is listening. */
async function startAgent(dataDir: string, port: number) {
  const child = spawn(process.execPath, [AGENT], {
    env: {
      ...process.env,
      LYNESIGN_PLAYER_DATA: dataDir,
      LYNESIGN_PLAYER_PORT: String(port),
      LYNESIGN_PLAYER_PAGE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  await new Promise<void>((ready, failed) => {
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("is listening")) ready();
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", () => failed(new Error(`The player stopped.\n${output}`)));
  });

  return {
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill();
      await exited;
    },
  };
}
