/**
 * Packs the built player into `player/release/<version>.lsrelease`, signed, for
 * uploading in Admin under Releases.
 *
 *   npm run player:release
 *
 * The private key is read from LYNESIGN_RELEASE_KEY, or
 * ~/.lynesign/release-key.pem, which `npm run release:keys` makes.
 */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { packRelease, type ReleaseFile } from "@/lib/releases/format";

/** Every file under `folder`, as paths with forward slashes from `dist`. */
async function filesUnder(dist: string, folder: string): Promise<string[]> {
  const entries = await readdir(join(dist, folder), { withFileTypes: true });
  const paths = await Promise.all(
    entries.map((entry) => {
      const path = `${folder}/${entry.name}`;
      return entry.isDirectory() ? filesUnder(dist, path) : [path];
    }),
  );
  return paths.flat().sort();
}

/** Writes the release of the build in `dist` into `outDir`, and answers where. */
export async function writePlayerRelease(
  dist: string,
  outDir: string,
  privateKeyPem: string,
): Promise<string> {
  const version = (await readFile(join(dist, "version"), "utf8")).trim();
  const page = await filesUnder(dist, "page");
  if (!page.includes("page/index.html")) throw new Error("The built page is missing.");

  // Where each file is in the build, where the Pi puts it and whether it runs.
  const wanted: [from: string, path: string, mode: number][] = [
    ["agent.mjs", "agent.mjs", 0o644],
    ["kiosk.sh", "kiosk.sh", 0o755],
    ["splash/splash.png", "splash.png", 0o644],
    ...page.map((path): [string, string, number] => [path, path, 0o644]),
  ];
  const files: ReleaseFile[] = await Promise.all(
    wanted.map(async ([from, path, mode]) => ({
      path,
      mode,
      data: await readFile(join(dist, from)),
    })),
  );

  await mkdir(outDir, { recursive: true });
  const out = join(outDir, `${version}.lsrelease`);
  await writeFile(out, packRelease(version, files, privateKeyPem));
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const keyPath =
    process.env.LYNESIGN_RELEASE_KEY || join(homedir(), ".lynesign", "release-key.pem");
  const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  readFile(keyPath, "utf8")
    .then((key) => writePlayerRelease(at("../player/dist"), at("../player/release"), key))
    .then((out) => console.log(`Release written to ${out}`))
    .catch((err: Error) => {
      console.error(err.message);
      process.exitCode = 1;
    });
}
