import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";

import { getEnv } from "@/platform/config/env";
import { getDb } from "@/platform/db";

import { accAccount, accRateLimit, accSession, accUser, accVerification } from "../schema";

/** The window of the sign-in limit (ACC-D6). */
export const SIGN_IN_WINDOW_SECONDS = 300;

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

function createAuth() {
  const env = getEnv();
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.BETTER_AUTH_URL],
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      // The adapter looks tables up by model name.
      schema: {
        acc_user: accUser,
        acc_session: accSession,
        acc_account: accAccount,
        acc_verification: accVerification,
        acc_rate_limit: accRateLimit,
      },
      transaction: true,
    }),
    user: { modelName: "acc_user" },
    // No cookieCache: a revoked session or an archived client must stop working on the next request.
    session: { modelName: "acc_session" },
    account: { modelName: "acc_account" },
    verification: { modelName: "acc_verification" },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    // Only requests through auth.handler count; auth.api calls bypass the limiter.
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "acc_rate_limit",
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: SIGN_IN_WINDOW_SECONDS, max: 10 } },
    },
    advanced: {
      cookiePrefix: "bubblechat",
      database: { generateId: "uuid" },
      // x-forwarded-for as rewritten from the TCP peer by the client IP preload
      // (src/platform/http/client-ip.ts), or a header the reverse proxy sets.
      ipAddress: {
        ipAddressHeaders: [env.BUBBLECHAT_CLIENT_IP_HEADER ?? "x-forwarded-for"],
        trustedProxies: env.BUBBLECHAT_TRUSTED_PROXIES,
      },
    },
    // Must stay the last plugin: it writes the cookies of a Server Action (changeOwnPassword).
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;

// Next.js can load this module more than once per process; one instance is shared through globalThis.
const AUTH = Symbol.for("bubblechat.auth");
const holder = globalThis as typeof globalThis & { [AUTH]?: Auth };

/** Better Auth, created on first use: the build has no environment, so never at import time. */
export function getAuth(): Auth {
  holder[AUTH] ??= createAuth();
  return holder[AUTH];
}

const routedToBetterAuth = new Set(["/api/auth/sign-in/email", "/api/auth/sign-out"]);

/**
 * Only signing in and out reach Better Auth over HTTP. Its other endpoints
 * (sign-up, update-user, change-password, session listing...) would bypass the
 * rules of this core, so they answer 404 without touching it.
 */
export function isRoutedToBetterAuth(method: string, url: string): boolean {
  return method === "POST" && routedToBetterAuth.has(new URL(url).pathname);
}