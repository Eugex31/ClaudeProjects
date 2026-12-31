// Makes the key LyneSign signs player releases with. Run it once.
//
// Usage: npm run release:keys
//
// The private key goes to LYNESIGN_RELEASE_KEY, or ~/.lynesign/release-key.pem.
// It never goes to the server or the repository: keep a copy of it somewhere
// safe. The public key goes to player/release-key.pub, which is committed. A key
// that is already there is never overwritten.

import { generateKeyPairSync } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Writes a new pair, or nothing when either file is there already.
 *
 * @param {string} privatePath
 * @param {string} publicPath
 */
export async function writeReleaseKeys(privatePath, publicPath) {
  for (const path of [privatePath, publicPath]) {
    if (existsSync(path)) throw new Error(`There is already a key at ${path}. Nothing was written.`);
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  await mkdir(dirname(privatePath), { recursive: true, mode: 0o700 });
  await mkdir(dirname(publicPath), { recursive: true });
  // "wx" fails on a file that appeared meanwhile.
  await writeFile(privatePath, privateKey, { flag: "wx", mode: 0o600 });
  await writeFile(publicPath, publicKey, { flag: "wx" });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const privatePath =
    process.env.LYNESIGN_RELEASE_KEY || join(homedir(), ".lynesign", "release-key.pem");
  const publicPath = fileURLToPath(new URL("../player/release-key.pub", import.meta.url));
  try {
    await writeReleaseKeys(privatePath, publicPath);
    console.log(`Private key: ${privatePath}\nKeep a copy of it somewhere safe.`);
    console.log(`Public key: ${publicPath}\nCommit this one.`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
