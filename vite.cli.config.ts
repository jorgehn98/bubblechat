import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The standalone Next.js output does not include src/cli, so each command the
// image runs with node (CLI commands and the server's client IP preload) is
// bundled with its dependencies into one file.
export default defineConfig({
  resolve: { alias: { "@": entry("./src") } },
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: true,
    outDir: "dist/cli",
    emptyOutDir: true,
    target: "node26",
    minify: false,
    rolldownOptions: {
      input: {
        "reset-admin": entry("./src/cli/reset-admin.ts"),
        "client-ip-preload": entry("./src/platform/http/client-ip-preload.ts"),
      },
      output: { entryFileNames: "[name].mjs" },
    },
  },
});