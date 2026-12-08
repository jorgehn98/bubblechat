import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));

// Local default: the compose Postgres on host port 55432 (see docker-compose.yml).
// CI overrides it with its own service. Tests use a separate database so they
// never touch development data. Set on process.env so both the global setup
// (main process) and the test workers see it.
process.env.TEST_DATABASE_URL ??= "postgres://bubblechat:bubblechat@127.0.0.1:55432/bubblechat_test";

export default defineConfig({
  resolve: { alias: { "@": src } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["tests/integration/global-setup.ts"],
          // Integration tests share one database: run files one at a time.
          fileParallelism: false,
        },
      },
    ],
  },
});