// Builds the player page into player/dist/page. Run through player/build.mjs.

import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: at("./page"),
  plugins: [react()],
  resolve: { alias: { "@": at("../src") } },
  // The project's PostCSS config is the form Next.js reads, which Vite rejects.
  // The page is styled inline, so it needs none.
  css: { postcss: { plugins: [] } },
  build: { outDir: at("./dist/page"), emptyOutDir: true },
});
