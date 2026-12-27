// Writes player/dist: everything that goes to the Raspberry Pi. The program is
// one file with no packages to install there.
//
// Usage: npm run player:build

import { copyFile, cp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { build as buildProgram } from "esbuild";
import { build as buildPage } from "vite";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

await rm(at("./dist"), { recursive: true, force: true });
await buildPage({ configFile: at("./vite.config.ts") });
await buildProgram({
  entryPoints: [at("./agent/main.ts")],
  outfile: at("./dist/agent.mjs"),
  bundle: true,
  platform: "node",
  // The oldest Node the install script accepts is in this line.
  target: "node18",
  format: "esm",
});
await copyFile(at("./install.sh"), at("./dist/install.sh"));
await cp(at("./splash"), at("./dist/splash"), { recursive: true });
