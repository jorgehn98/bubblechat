import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

// The standalone Next.js output does not include src/cli, so each CLI command
// is bundled with its dependencies into one file the image runs with node.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: fileURLToPath(new URL("./src/cli/reset-admin.ts", import.meta.url)),
    outDir: "dist/cli",
    emptyOutDir: true,
    target: "node26",
    minify: false,
    rolldownOptions: { output: { entryFileNames: "[name].mjs" } },
  },
});