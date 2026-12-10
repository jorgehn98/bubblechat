import { isIP } from "node:net";

import { z } from "zod";

const httpUrl = z
  .url({ protocol: /^https?$/ })
  .transform((value) => value.replace(/\/+$/, ""));

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

// A base URL the server calls (OpenRouter, which receives the instance's key; the Railway API, which receives
// the workspace token; the ECB): plain http only to this machine, and no credentials, query or fragment that
// could end up in logs or confuse paths.
const apiBaseUrl = httpUrl.refine((value) => {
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

/** An IP address or a CIDR range (`10.0.0.0/8`, `fd00::/8`), as Better Auth's trustedProxies accepts them. */
function isAddressOrRange(value: string): boolean {
  const [address = "", prefix, ...rest] = value.split("/");
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const isHttp = (url: URL | null): url is URL => url !== null && /^https?:$/.test(url.protocol);

export const envSchema = z
  .object({
    DATABASE_URL: postgresUrl,
    // Connections of the app's own pool. The job queue opens its own besides (pg-boss, 10 by default), and the total
    // must stay under Postgres's max_connections (100 by default): see docs/guides/deploy.md.
    DATABASE_POOL_MAX: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(200).default(10)),
    BUBBLECHAT_PUBLIC_URL: httpUrl,
    BUBBLECHAT_SECRET_KEY: secretKey,
    BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
    BETTER_AUTH_URL: httpUrl,
    ADMIN_EMAIL: z.email(),
    // 128 is the most Better Auth accepts at sign-in.
    ADMIN_PASSWORD: z.string().min(12, "must be at least 12 characters").max(128, "must be at most 128 characters"),
    OPENROUTER_API_KEY: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    // Creates a workspace and a key per client (models core). Unset, every client uses the instance key.
    OPENROUTER_MANAGEMENT_KEY: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
    // One existing workspace for every client's key, instead of a workspace per client. Same shape as the ids
    // OpenRouter returns (models core).
    OPENROUTER_WORKSPACE_ID: z.preprocess(
      emptyAsUndefined,
      z
        .string()
        .trim()
        .regex(/^(?!\.+$)[A-Za-z0-9_.-]{1,128}$/, "must be an OpenRouter workspace id")
        .optional(),
    ),
    // Another OpenRouter-compatible endpoint (a proxy, a test server). The models core owns the default.
    OPENROUTER_BASE_URL: z.preprocess(emptyAsUndefined, apiBaseUrl.optional()),
    // Another source of the ECB's USD/EUR reference rates (billing core): a mirror or a test server.
    ECB_API_URL: z.preprocess(emptyAsUndefined, apiBaseUrl.optional()),
    // Another Railway GraphQL endpoint (a test server). The infra core owns the default.
    RAILWAY_API_URL: z.preprocess(emptyAsUndefined, apiBaseUrl.optional()),
    // Turns off the in-process job worker (decision 0005); the web server keeps running.
    BUBBLECHAT_WORKER_ENABLED: z.preprocess(emptyAsUndefined, z.stringbool().default(true)),
    // How long a stop waits for the requests in progress (an answer takes what the model takes) before
    // cutting them. The orchestrator's own grace period must be longer: see docs/guides/deploy.md.
    BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(0).max(3600).default(120)),
    // A header with the client IP that the reverse proxy sets and overwrites (cf-connecting-ip...).
    // Unset, the client IP comes from the TCP peer through x-forwarded-for, rewritten by the
    // client IP preload (src/platform/http/client-ip.ts).
    BUBBLECHAT_CLIENT_IP_HEADER: z.preprocess(
      emptyAsUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9-]{1,64}$/, "must be an HTTP header name")
        .transform((value) => value.toLowerCase())
        .optional(),
    ),
    // Reverse proxies in front of the app that append to x-forwarded-for: IPs or CIDR ranges.
    BUBBLECHAT_TRUSTED_PROXIES: z.preprocess(
      emptyAsUndefined,
      z
        .string()
        .transform((value) => value.split(",").map((entry) => entry.trim()).filter(Boolean))
        .pipe(z.array(z.string()).max(32).refine((list) => list.every(isAddressOrRange), "must list IP addresses or CIDR ranges"))
        .default([]),
    ),
  })
  .superRefine((env, context) => {
    // Session cookies, CSRF origin checks and redirects all assume one origin.
    // Zod runs this even when a field failed: skip what the field rules already report.
    const publicUrl = URL.parse(env.BUBBLECHAT_PUBLIC_URL);
    const authUrl = URL.parse(env.BETTER_AUTH_URL);
    if (!isHttp(publicUrl) || !isHttp(authUrl)) return;
    if (authUrl.origin !== publicUrl.origin) {
      context.addIssue({ code: "custom", path: ["BETTER_AUTH_URL"], message: "must have the same origin as BUBBLECHAT_PUBLIC_URL" });
    }
    if (publicUrl.protocol !== "https:" && !localHosts.has(publicUrl.hostname)) {
      context.addIssue({ code: "custom", path: ["BUBBLECHAT_PUBLIC_URL"], message: "must use https outside localhost" });
    }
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