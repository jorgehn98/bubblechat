import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { bubblechatStyles } from "./widget/vite.config";

const src = fileURLToPath(new URL("./src", import.meta.url));

// Server for integration tests. The global setup connects with this URL, creates
// a fresh database per run and drops it at the end, so the database in the URL
// only needs to exist and the user needs CREATEDB. Local default: the compose
// Postgres on host port 55432. Set on process.env so the global setup (main
// process) sees it.
process.env.TEST_DATABASE_URL ??= "postgres://bubblechat:bubblechat@127.0.0.1:55432/postgres";

export default defineConfig({
  resolve: { alias: { "@": src } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.{ts,tsx}", "tests/unit/**/*.test.{ts,tsx}", "tests/guardians/**/*.test.ts"],
          // Tests that need Postgres are named *.int.test.ts and run in the integration project.
          exclude: ["**/*.int.test.ts", "**/node_modules/**", "tests/guardians/fixtures/**"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts", "src/**/*.int.test.ts", "tests/guardians/**/*.int.test.ts"],
          exclude: ["**/node_modules/**", "tests/guardians/fixtures/**"],
          globalSetup: ["tests/integration/global-setup.ts"],
          setupFiles: ["tests/integration/setup-env.ts"],
          // Files of one run share its database: run them one at a time.
          fileParallelism: false,
          // A test here may wait on Postgres itself, not only on the code: an import preview's ANALYZE of the shared
          // staging table waits for an autovacuum of it, which the large imports of earlier files trigger. That wait is
          // legitimate (CAT-D17) but on a loaded CI runner it went past the default 5 s once. Tests that are slow by
          // design still set their own, longer timeout.
          testTimeout: 15_000,
        },
      },
      {
        extends: true,
        plugins: [bubblechatStyles()],
        oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
        test: {
          name: "widget",
          environment: "happy-dom",
          include: ["widget/src/**/*.test.{ts,tsx}"],
          // Tests add the embed <script> tag; never fetch or run it.
          environmentOptions: { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true } } },
        },
      },
    ],
  },
});