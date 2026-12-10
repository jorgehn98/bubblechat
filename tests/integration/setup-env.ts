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
  // Sign-ins in tests arrive as if through a reverse proxy in TEST-NET-1 that appends to
  // x-forwarded-for, the way the client IP preload hands them to Better Auth.
  BUBBLECHAT_TRUSTED_PROXIES: "192.0.2.0/24",
});