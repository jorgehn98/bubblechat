import type { z } from "zod";

import type { privacySchema, ProviderChoice } from "./input";

/** `provider.order` prefers the slug and lets OpenRouter fall back to other providers; `provider.only` allows that one alone (MDL-D27). */
function providerRouting(provider: ProviderChoice | undefined): { order: string[] } | { only: string[] } | Record<string, never> {
  if (provider === undefined) return {};
  return provider.only ? { only: [provider.slug] } : { order: [provider.slug] };
}

/**
 * The `provider` object of every request to OpenRouter, whatever the endpoint (chat, embeddings, rerank): the data policy
 * (`data_collection: "deny"` unless the caller allows it, `zdr` only when asked, MDL-D5) and the provider the caller pins,
 * if any (MDL-D27). The data policy and the account's allowed providers still filter a pinned one: with `only`, a provider
 * that does not meet them answers 404 at once.
 */
export function providerPreferences(privacy: z.infer<typeof privacySchema> | undefined, provider: ProviderChoice | undefined) {
  return {
    data_collection: privacy?.dataCollection ?? "deny",
    ...(privacy?.zdr ? { zdr: true } : {}),
    ...providerRouting(provider),
  } as const;
}
