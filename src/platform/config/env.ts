import { z } from "zod";

const httpUrl = z
  .url({ protocol: /^https?$/ })
  .transform((value) => value.replace(/\/+$/, ""));

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

// It receives the instance's OpenRouter key: plain http only to this machine,
// and no credentials, query or fragment that could end up in logs or confuse paths.
const openRouterBaseUrl = httpUrl.refine((value) => {
  const url = new URL(value);
  const secure = url.protocol === "https:" || loopbackHosts.has(url.hostname);
  return secure && !url.username && !url.password && !url.search && !url.hash;
}, "must be https (http only for localhost), without credentials, query or fragment");

// 32 random bytes, base64 encoded: the AES-256 key for secrets stored in the database.
const secretKey = z.string().refine((value) => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  return Buffer.from(value, "base64").length === 32;
}, "must be 32 bytes encoded as base64 (openssl rand -base64 32)");

const emptyAsUndefined = (value: unknown) => (value === "" ? undefined : value);

export const envSchema = z.object({
  DATABASE_URL: postgresUrl,
  BUBBLECHAT_PUBLIC_URL: httpUrl,
  BUBBLECHAT_SECRET_KEY: secretKey,
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: httpUrl,
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(12, "must be at least 12 characters"),
  OPENROUTER_API_KEY: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  // Another OpenRouter-compatible endpoint (a proxy, a test server). The models core owns the default.
  OPENROUTER_BASE_URL: z.preprocess(emptyAsUndefined, openRouterBaseUrl.optional()),
  // Turns off the in-process job worker (decision 0005); the web server keeps running.
  BUBBLECHAT_WORKER_ENABLED: z.preprocess(emptyAsUndefined, z.stringbool().default(true)),
  // Header with the client IP for login rate limits. Only trustworthy when the
  // reverse proxy in front of the app sets it and overwrites any value the client sent.
  BUBBLECHAT_CLIENT_IP_HEADER: z.preprocess(
    emptyAsUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/, "must be an HTTP header name")
      .transform((value) => value.toLowerCase())
      .default("x-forwarded-for"),
  ),
});

export type Env = z.infer<typeof envSchema>;

export class InvalidEnvError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "InvalidEnvError";
  }
}

/**
 * Validates a raw environment. Messages name the variable and the rule only,
 * never the received value, because the value may be a secret.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  throw new InvalidEnvError(
    result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  );
}

let cached: Env | undefined;

/** Validated configuration of this process, parsed once on first use. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}