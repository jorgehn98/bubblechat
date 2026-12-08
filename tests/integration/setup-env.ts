import { randomBytes } from "node:crypto";

import { inject } from "vitest";

// Runs before each integration test file: points the app configuration
// (getEnv, read lazily by getDb and Better Auth) at this run's database.
Object.assign(process.env, {
  DATABASE_URL: inject("testDatabaseUrl"),
  BUBBLECHAT_PUBLIC_URL: "http://localhost:3000",
  BUBBLECHAT_SECRET_KEY: randomBytes(32).toString("base64"),
  BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
  BETTER_AUTH_URL: "http://localhost:3000",
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD: "admin-password-for-tests",
  // A header no proxy would send, so tests choose the client IP of each sign-in.
  BUBBLECHAT_CLIENT_IP_HEADER: "x-test-client-ip",
});