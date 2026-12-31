// Writes player/dist: everything that goes to the Raspberry Pi. The program and
// the root helper are one file each, with no packages to install there.
// `dist/version` names the build, for `npm run player:release`.
//
// Usage: npm run player:build
// LYNESIGN_SERVER_URL, set in the shell or in the .env of the project, is the
// server address the setup screen starts with.

import { copyFile, cp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { build as buildProgram } from "esbuild";
import { build as buildPage } from "vite";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
/** YYYYMMDD.HHMM, in UTC. */
const version = new Date().toISOString().replace(/[-:]/g, "").replace("T", ".").slice(0, 13);

const dotEnv = await readFile(at("../.env"), "utf8").catch((err) => {
  if (err.code !== "ENOENT") throw err;
  return "";
});
const serverUrl = process.env.LYNESIGN_SERVER_URL ?? parseEnv(dotEnv).LYNESIGN_SERVER_URL ?? "";

await rm(at("./dist"), { recursive: true, force: true });
await buildPage({ configFile: at("./vite.config.ts") });
const program = {
  bundle: true,
  platform: "node",
  // The oldest Node the install script accepts is in this line.
  target: "node18",
  format: "esm",
  define: {
    __PLAYER_VERSION__: JSON.stringify(version),
    __SERVER_URL__: JSON.stringify(serverUrl),
  },
};
await buildProgram({
  ...program,
  entryPoints: [at("./agent/main.ts")],
  outfile: at("./dist/agent.mjs"),
});
await buildProgram({
  ...program,
  entryPoints: [at("./helper/main.ts")],
  outfile: at("./dist/helper.mjs"),
});
await copyFile(at("./release-key.pub"), at("./dist/release-key.pub"));
await copyFile(at("./install.sh"), at("./dist/install.sh"));
await copyFile(at("./kiosk.sh"), at("./dist/kiosk.sh"));
await cp(at("./splash"), at("./dist/splash"), { recursive: true });
await writeFile(at("./dist/version"), `${version}\n`);
