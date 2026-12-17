import { toPublicConfig, type PublicSource } from "@/cores/appearances/internal/public-config";
import { initialTexts } from "@/cores/appearances/internal/texts";
import { VISITOR_LANGUAGES } from "@/platform/i18n/visitor-languages";
import type { PublicStatus } from "@/cores/publication";

import type { Violation } from "./project";

/**
 * Guardian 7: the public configuration the widget receives must not carry a
 * prompt, a model id, tool URLs, secrets, tokens or keys. Each core that
 * produces public configuration registers a producer here; the scan is a deep
 * walk over keys and string values.
 */
export interface PublicConfigProducer {
  name: string;
  /** Returns a representative public configuration, as the widget would receive it. */
  produce(): unknown;
}

/** An appearance with everything filled in: every language, every text, both images, a link button, both links, an override Powered by. */
function fullAppearance(): PublicSource {
  const texts = initialTexts();
  for (const language of VISITOR_LANGUAGES) {
    texts[language].privacyUrl = "https://client.example/privacy";
    texts[language].legalUrl = "https://client.example/legal";
    texts[language].buttons = [
      { label: "Prices", kind: "message", value: "What are your prices?" },
      { label: "Docs", kind: "link", value: "https://client.example/docs" },
    ];
  }
  return {
    id: "0b9f2d6e-6a3c-4a49-8f3b-1c2d3e4f5a6b",
    name: "Client",
    accent: "#5b5bd6",
    theme: "auto",
    position: "right",
    radius: "lg",
    conversationPersistence: true,
    languages: [...VISITOR_LANGUAGES],
    defaultLanguage: "es",
    texts,
    proactive: { enabled: true, trigger: "idle", delaySeconds: 25 },
    poweredBy: { mode: "override", name: "Studio", url: "https://studio.example/" },
    imageVersions: { logo: 2, avatar: 1 },
    imageHosts: ["images.client.example"],
    feedbackEnabled: false,
  };
}

const publicConfig = () =>
  toPublicConfig(fullAppearance(), { name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" }, "en", "https://chat.example.net");

/** What publication.publicStatus gives for a non-active appearance: the state and the text the client wrote for it. */
const pausedStatus = (): PublicStatus => ({ state: "paused", message: initialTexts().en.statusPaused });

export const publicConfigProducers: PublicConfigProducer[] = [
  { name: "appearances.publicConfig", produce: publicConfig },
  { name: "publication.publicStatus", produce: pausedStatus },
  // The body of GET /api/widget/config, which is what the widget actually receives.
  { name: "widget.config", produce: () => ({ ...publicConfig(), status: pausedStatus() }) },
];

/** URL keys that are public by design wherever they appear. Any other URL, by key or by value, is rejected. */
export const publicUrlKeys = new Set(["privacyUrl", "legalUrl", "logoUrl", "avatarUrl"]);

/**
 * URLs under generic key names, public only at these paths (array indexes written `[]`): the
 * Powered by link and the value of a welcome button, which is a link when its kind is `link`.
 */
export const publicUrlPaths = new Set(["poweredBy.url", "texts.buttons[].value"]);

const isPublicUrl = (path: string, key: string | undefined) =>
  (key !== undefined && publicUrlKeys.has(key)) || publicUrlPaths.has(path.replaceAll(/\[\d+\]/g, "[]"));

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
      if (/^https?:\/\//i.test(value) && !isPublicUrl(at, key)) report(at, "URL outside the public allowlist");
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${at}[${index}]`, key));
    } else if (value !== null && typeof value === "object") {
      for (const [child, item] of Object.entries(value)) {
        const name = normalize(child);
        const childAt = at ? `${at}.${child}` : child;
        if (forbiddenKeys.has(name) || forbiddenKeyParts.some((part) => part.test(name))) report(childAt, "forbidden key");
        else if (urlKey.test(name) && !isPublicUrl(childAt, child)) report(childAt, "URL key outside the public allowlist");
        visit(item, childAt, child);
      }
    }
  };
  visit(config, "", undefined);
  return violations;
}