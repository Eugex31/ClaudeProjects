/** Making the signing key: once, and never over one that is there. Temporary folders only. */

import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { writeReleaseKeys } from "./release-keys.mjs";

let dir: string;
let privatePath: string;
let publicPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-keys-"));
  privatePath = join(dir, "private", "release-key.pem");
  publicPath = join(dir, "release-key.pub");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("release:keys", () => {
  it("writes a pair that signs and checks, the folder made for it", async () => {
    await writeReleaseKeys(privatePath, publicPath);

    const privateKey = createPrivateKey(await readFile(privatePath, "utf8"));
    const publicKey = createPublicKey(await readFile(publicPath, "utf8"));
    expect(privateKey.asymmetricKeyType).toBe("ed25519");
    const data = Buffer.from("a release");
    expect(verify(null, data, publicKey, sign(null, data, privateKey))).toBe(true);
    expect(await readFile(publicPath, "utf8")).not.toContain("PRIVATE");
  });

  it.each(["private", "public"] as const)(
    "writes nothing when the %s key is there already",
    async (there) => {
      const [kept, other] =
        there === "private" ? [join(dir, "kept.pem"), publicPath] : [publicPath, privatePath];
      await writeFile(kept, "the one in use");

      await expect(
        writeReleaseKeys(there === "private" ? kept : other, publicPath),
      ).rejects.toThrow("already");

      expect(await readFile(kept, "utf8")).toBe("the one in use");
      expect(existsSync(other)).toBe(false);
    },
  );
});
