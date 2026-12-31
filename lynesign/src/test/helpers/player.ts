/**
 * Shared by the end to end journeys that run the built player
 * (`player/dist/agent.mjs`, produced by `pretest:e2e`): content for it to play,
 * running it, and seeing what its page shows.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { expect, type Page } from "@playwright/test";

import { prisma } from "@/lib/db/root";
import { storage, assetStorageKey } from "@/lib/storage";

const AGENT = path.join(__dirname, "../../../player/dist/agent.mjs");
const SAMPLE_PNG = path.join(__dirname, "../fixtures/sample.png");

/** A customer with a playlist of one image, shown for 3 seconds. */
export async function seedImagePlaylist(
  name: string,
): Promise<{ organizationId: string; assetId: string; playlistId: string }> {
  const png = readFileSync(SAMPLE_PNG);
  const org = await prisma.organization.create({ data: { name, slug: `player-${Date.now()}` } });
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
  return { organizationId, assetId: asset.id, playlistId: playlist.id };
}

/** The image is on screen, loaded, and served by the player itself. */
export async function expectImageFromTheCard(page: Page, timeout = 30_000): Promise<void> {
  const image = page.locator("img");
  await expect(image).toBeVisible({ timeout });
  await expect(image).toHaveAttribute("src", /^\/media\//, { timeout: 30_000 });
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
}

export async function listen(server: Server, port = 0): Promise<number> {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  server.close();
  return port;
}

/** Runs the built player on a data directory and waits until it is listening. */
export async function startAgent(
  dataDir: string,
  port: number,
  env: Record<string, string> = {},
) {
  const child = spawn(process.execPath, [AGENT], {
    env: {
      ...process.env,
      LYNESIGN_PLAYER_DATA: dataDir,
      LYNESIGN_PLAYER_PORT: String(port),
      LYNESIGN_PLAYER_PAGE: "",
      ...env,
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
