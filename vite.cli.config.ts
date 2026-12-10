import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The standalone Next.js output does not include src/cli, so each command the
// image runs with node (CLI commands, the server's client IP preload and the knowledge
// extraction child) is bundled with its dependencies into one file. The PDF library
// puts its engine in a chunk next to the entry, so the whole directory is copied.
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
        "purge-now": entry("./src/cli/purge-now.ts"),
        "reconcile-now": entry("./src/cli/reconcile-now.ts"),
        "reindex-knowledge": entry("./src/cli/reindex-knowledge.ts"),
        "client-ip-preload": entry("./src/platform/http/client-ip-preload.ts"),
        // The knowledge core spawns it to read PDF and DOCX files in a bounded process (KNO-D2).
        "knowledge-extract": entry("./src/cores/knowledge/internal/extract/child.ts"),
      },
      output: { entryFileNames: "[name].mjs" },
    },
  },
});