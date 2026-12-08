import type { Violation } from "./project";

/**
 * Guardian 7: the public configuration the widget receives must not carry a
 * prompt, a model id, tool URLs, secrets, tokens or keys. Each core that
 * produces public configuration registers a producer here (none today); the
 * scan is a deep walk over keys and string values.
 */
export interface PublicConfigProducer {
  name: string;
  /** Returns a representative public configuration, as the widget would receive it. */
  produce(): unknown;
}

export const publicConfigProducers: PublicConfigProducer[] = [];

/** URL keys that are public by design. Any other URL, by key or by value, is rejected. */
export const publicUrlKeys = new Set(["privacyUrl", "logoUrl"]);

const normalize = (key: string) => key.toLowerCase().replaceAll(/[^a-z0-9]/g, "");

const forbiddenKeys = new Set([
  "model",
  "models",
  "modelid",
  "fallbackmodels",
  "provider",
  "headers",
  "authorization",
  "key",
  "token",
  "secret",
  "password",
  "tools",
  "webhook",
  "webhooks",
  "mcp",
  "mcpservers",
]);
const forbiddenKeyParts = [/prompt/, /instructions$/, /secret$/, /password$/, /apikey$/, /privatekey$/, /token$/, /credentials?$/];
const urlKey = /(url|uri|endpoint)$/;

const forbiddenValues: [RegExp, string][] = [
  [/\bsk-[A-Za-z0-9_-]{8,}/, "API key"],
  [/\bbearer\s+\S+/i, "bearer token"],
  [/\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+/, "JWT"],
  [/\{\{[\s\S]*?\}\}/, "template placeholder"],
  [
    /^(openai|anthropic|google|meta-llama|mistralai|deepseek|x-ai|qwen|cohere|openrouter|nousresearch|microsoft|amazon|perplexity)\/[\w.:-]+$/i,
    "model id",
  ],
];

export function scanPublicConfig(producer: string, config: unknown): Violation[] {
  const violations: Violation[] = [];
  const report = (at: string, reason: string) =>
    violations.push({
      guardian: "public-config",
      key: `${producer}:${at} [${reason}]`,
      message: `public config of ${producer} at ${at}: ${reason}`,
    });
  const visit = (value: unknown, at: string, key: string | undefined) => {
    if (typeof value === "string") {
      for (const [pattern, reason] of forbiddenValues) if (pattern.test(value)) report(at, reason);
      if (/^https?:\/\//i.test(value) && !(key && publicUrlKeys.has(key))) report(at, "URL outside the public allowlist");
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${at}[${index}]`, key));
    } else if (value !== null && typeof value === "object") {
      for (const [child, item] of Object.entries(value)) {
        const name = normalize(child);
        const childAt = at ? `${at}.${child}` : child;
        if (forbiddenKeys.has(name) || forbiddenKeyParts.some((part) => part.test(name))) report(childAt, "forbidden key");
        else if (urlKey.test(name) && !publicUrlKeys.has(child)) report(childAt, "URL key outside the public allowlist");
        visit(item, childAt, child);
      }
    }
  };
  visit(config, "", undefined);
  return violations;
}