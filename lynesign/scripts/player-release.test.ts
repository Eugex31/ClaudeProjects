/** Packing a built player into a signed file, with a key of the test's own. */

import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { openRelease } from "@/lib/releases/format";
import { writePlayerRelease } from "./player-release";

const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

let dir: string;

async function put(path: string, data: string) {
  await mkdir(dirname(join(dir, "dist", path)), { recursive: true });
  await writeFile(join(dir, "dist", path), data);
}

const build = () => writePlayerRelease(join(dir, "dist"), join(dir, "release"), privateKey);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-release-"));
  await put("version", "20261230.1200\n");
  await put("agent.mjs", "agent");
  await put("kiosk.sh", "#!/bin/sh\n");
  await put("splash/splash.png", "png");
  await put("page/index.html", "page");
  await put("page/assets/index-a.js", "script");
  await put("install.sh", "not in a release");
  await put("splash/lynesign.script", "not in a release");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("player:release", () => {
  it("packs the program, its page, the start script and the background", async () => {
    const path = await build();

    expect(path).toBe(join(dir, "release", "20261230.1200.lsrelease"));
    const { version, files } = openRelease(await readFile(path), publicKey);
    expect(version).toBe("20261230.1200");
    expect(files.map(({ path, mode, data }) => [path, mode, data.toString()])).toEqual([
      ["agent.mjs", 0o644, "agent"],
      ["kiosk.sh", 0o755, "#!/bin/sh\n"],
      ["splash.png", 0o644, "png"],
      ["page/assets/index-a.js", 0o644, "script"],
      ["page/index.html", 0o644, "page"],
    ]);
  });

  it.each(["version", "agent.mjs", "kiosk.sh", "splash/splash.png", "page/index.html"])(
    "makes no release without %s",
    async (path) => {
      await rm(join(dir, "dist", path));
      await expect(build()).rejects.toThrow();
    },
  );
});
